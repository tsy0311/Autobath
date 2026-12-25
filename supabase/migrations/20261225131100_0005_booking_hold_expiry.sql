-- Draft: pending public requests hold a slot up to 24 hours, or until the booked start.
-- Existing rows are grandfathered (NULL expiry); an owner can reconcile historical pending rows.
-- No stock changes. Expired holds are excluded from availability immediately and cancelled
-- atomically on the next booking attempt for that date, retaining the audit record.
alter table public.bookings add column expires_at timestamptz;
create index bookings_pending_expiry_idx on public.bookings (date, expires_at)
  where status = 'pending' and expires_at is not null;

create or replace function public.booking_hold_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare shop_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if tg_op = 'INSERT' then
    if current_setting('role', true) in ('anon','authenticated') and not public.is_admin() then
      if new.date < shop_today or new.date > shop_today + 60 then
        raise exception 'Book from today up to 60 days ahead' using errcode = 'P0001';
      end if;
      if new.time_slot !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'Invalid time slot' using errcode = 'P0001';
      end if;
      -- Serialize public inserts across dates before the later throttle check.
      perform pg_advisory_xact_lock(hashtext('visitor-submit:bookings'));
      new.created_at := now();
      new.updated_at := now();
      new.expires_at := least(now() + interval '24 hours',
        (new.date + new.time_slot::time) at time zone 'Asia/Kuala_Lumpur');
      if new.expires_at <= now() then
        raise exception 'Booking time must be in the future' using errcode = 'P0001';
      end if;
    end if;
  elsif new.status in ('pending','confirmed','completed') and new.status is distinct from old.status
      and old.status in ('pending','cancelled') and old.expires_at <= now() then
    raise exception 'Booking hold expired; create a new booking' using errcode = 'P0001';
  end if;
  if new.status <> 'cancelled' then
    -- Same lock as the overlap trigger. Alphabetic trigger order runs this cleanup first.
    perform pg_advisory_xact_lock(hashtext('booking:' || new.date::text));
    update public.bookings set status = 'cancelled'
      where date = new.date and status = 'pending' and expires_at <= now()
        and id is distinct from new.id;
  end if;
  return new;
end $$;
revoke all on function public.booking_hold_guard() from public, anon, authenticated;
create trigger bookings_00_hold_guard before insert or update of date,time_slot,duration_minutes,status
  on public.bookings for each row execute function public.booking_hold_guard();

create or replace function public.booked_slots(p_date date)
returns table (time_slot text, duration_minutes int)
language sql stable security definer set search_path = '' as $$
  select b.time_slot, b.duration_minutes from public.bookings b
  where b.date = p_date and b.status <> 'cancelled'
    and not (b.status = 'pending' and coalesce(b.expires_at <= now(), false))
$$;

drop policy "public submit" on public.bookings;
create policy "public submit" on public.bookings for insert to anon, authenticated
  with check (status = 'pending'
    and date between (now() at time zone 'Asia/Kuala_Lumpur')::date
      and (now() at time zone 'Asia/Kuala_Lumpur')::date + 60
    and duration_minutes between 15 and 480);

-- Optional service-side maintenance can materialize all expired holds without visitor access.
create or replace function public.expire_booking_holds() returns bigint
language plpgsql security definer set search_path = '' as $$
declare n bigint;
begin
  update public.bookings set status = 'cancelled'
    where status = 'pending' and expires_at <= now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.expire_booking_holds() from public, anon, authenticated;
grant execute on function public.expire_booking_holds() to service_role;

-- Contact and review forms: 3/mailbox/hour and 30/site/10 minutes per table.
-- Visitor timestamps are server-owned. Serialise visitor inserts per table to avoid concurrent bypass.
create index contact_messages_email_created_at_idx on public.contact_messages (public.normalize_email(email), created_at);
create index contact_messages_created_at_idx on public.contact_messages(created_at);
create index reviews_email_created_at_idx on public.reviews (public.normalize_email(customer_email), created_at);
create index reviews_created_at_idx on public.reviews(created_at);
create or replace function public.visitor_submission_throttle() returns trigger
language plpgsql security definer set search_path = '' as $$
declare mailbox text; recent int; global_recent int;
begin
  if current_setting('role', true) in ('anon','authenticated') and not public.is_admin() then
    perform pg_advisory_xact_lock(hashtext('visitor-submit:' || tg_table_name));
    new.created_at := now();
    if tg_table_name = 'contact_messages' then
      new.updated_at := now();
      mailbox := public.normalize_email(new.email);
      select count(*) into recent from public.contact_messages
        where public.normalize_email(email) = mailbox and created_at > now() - interval '1 hour';
      select count(*) into global_recent from public.contact_messages where created_at > now() - interval '10 minutes';
    elsif tg_table_name = 'reviews' then
      mailbox := public.normalize_email(new.customer_email);
      select count(*) into recent from public.reviews
        where public.normalize_email(customer_email) = mailbox and created_at > now() - interval '1 hour';
      select count(*) into global_recent from public.reviews where created_at > now() - interval '10 minutes';
    else
      raise exception 'Unsupported submission';
    end if;
    if recent >= 3 or global_recent >= 30 then
      raise exception 'too many submissions, please try again later' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.visitor_submission_throttle() from public, anon, authenticated;
create trigger contact_messages_throttle before insert on public.contact_messages
  for each row execute function public.visitor_submission_throttle();
create trigger reviews_throttle before insert on public.reviews
  for each row execute function public.visitor_submission_throttle();

-- Supabase-managed utility may exist live but is absent on replay. Do not remove it or its event trigger.
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;
