create or replace function public.bookings_check_overlap() returns trigger
language plpgsql set search_path = public as $$
declare s int; e int; bs int; be int; r record;
begin
  if new.status = 'cancelled' then return new; end if;
  if new.time_slot !~ '^[0-2][0-9]:[0-5][0-9]$' then raise exception 'Invalid time slot' using errcode = 'P0001'; end if;
  if extract(dow from new.date) = 2 then raise exception 'Closed on Tuesdays' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('booking:' || new.date::text));
  s := split_part(new.time_slot, ':', 1)::int * 60 + split_part(new.time_slot, ':', 2)::int;
  e := s + new.duration_minutes;
  for r in select time_slot, duration_minutes from public.bookings
           where date = new.date and status <> 'cancelled' and id is distinct from new.id loop
    bs := split_part(r.time_slot, ':', 1)::int * 60 + split_part(r.time_slot, ':', 2)::int;
    be := bs + coalesce(r.duration_minutes, 60);
    if (s >= bs and s < be + 15) or (e > bs and e <= be) or (s <= bs and e >= be)
       or (bs <= s and be >= e) or (e > bs - 15 and e <= bs) then
      raise exception 'Time slot not available' using errcode = 'P0001';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.bookings_check_overlap() from public, anon, authenticated;

create trigger bookings_check_overlap before insert or update of date, time_slot, duration_minutes, status
  on public.bookings for each row execute function public.bookings_check_overlap();

create or replace function public.my_bookings(p_email text)
returns table (id bigint, service_name text, date date, time_slot text, duration_minutes int,
               vehicle_type text, status text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.id, b.service_name, b.date, b.time_slot, b.duration_minutes, b.vehicle_type, b.status, b.created_at
  from public.bookings b
  where lower(b.customer_email) = lower(p_email)
  order by b.date desc, b.time_slot desc
  limit 100
$$;
revoke all on function public.my_bookings(text) from public;
grant execute on function public.my_bookings(text) to anon, authenticated;
