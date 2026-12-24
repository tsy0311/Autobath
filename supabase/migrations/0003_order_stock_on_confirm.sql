-- Stock is taken when an order is confirmed, not when a visitor checks out (security finding F12),
-- plus the fixes from the independent review of commit 668af15.
--
-- Before: anonymous create_order() decremented stock for every pending order, with no limit,
-- so anyone could empty the shop's stock with unpaid orders.
-- After:
--   * create_order() checks stock but takes none. It validates the email and is throttled per
--     normalised email (case, spaces, plus tags, gmail dots) and site-wide.
--   * Stock is taken once, when an admin moves the order to processing/shipped/delivered/completed
--     or marks the payment verified. A payment webhook (service_role) doing the same update gets the
--     same result. If stock ran out meanwhile, that update fails with "not enough stock".
--   * Cancelling an order that holds stock gives back exactly what was taken, verified or not.
--   * Pending, unverified orders without a payment proof expire after 48 hours
--     (expire_pending_orders(), which every checkout also runs, so no schedule is required).
--   * Visitors no longer read review rows (they held customer email and ids); approved reviews are
--     served without personal data by approved_reviews().
--   * my_bookings() (called by the My Bookings page) exists and returns only the signed-in user's
--     own bookings.
--   * Visitor bookings have a sane duration and are throttled; payment-proof uploads have a
--     site-wide cap.
--   * Security definer functions pin an empty search_path.
-- Draft for local review. Apply to the live project only after the owner approves it.
begin;

-- ---------- helpers ----------

-- Same mailbox, same key: lowercase, trimmed, plus tag dropped, gmail dots dropped.
create or replace function public.normalize_email(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when v.dom in ('gmail.com', 'googlemail.com') then replace(v.loc, '.', '') || '@gmail.com'
    else v.loc || '@' || v.dom end
  from (select split_part(split_part(lower(btrim(p)), '@', 1), '+', 1) as loc,
               split_part(lower(btrim(p)), '@', 2) as dom) v
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
$$;

create or replace function public.booked_slots(p_date date)
returns table (time_slot text, duration_minutes int)
language sql stable security definer set search_path = '' as $$
  select b.time_slot, b.duration_minutes from public.bookings b
  where b.date = p_date and b.status <> 'cancelled'
$$;

-- ---------- orders: stock is taken on confirm ----------

alter table public.orders
  add column if not exists stock_taken boolean not null default false;
alter table public.order_items
  add column if not exists product_stock_taken int;  -- units taken from products.stock (variant orders may take fewer)

-- Existing orders were created by the old checkout, which already took stock for every order.
-- Every order not cancelled still holds that stock: confirming it takes none, cancelling it returns it.
-- Stock counts are not changed here. Note the 2026-12-20 Shopee sync (0002) reset stock counts, so
-- cancelling an order made before that sync can overstate stock; review those by hand.
update public.orders set stock_taken = (status <> 'cancelled');
update public.order_items oi set product_stock_taken = oi.quantity
  from public.orders o where o.id = oi.order_id and o.stock_taken;

create index if not exists orders_status_created_at_idx on public.orders (status, created_at);
create index if not exists orders_email_created_at_idx on public.orders (public.normalize_email(customer_email), created_at);

-- Take or return stock when an order's status or payment state changes.
create or replace function public.orders_sync_stock() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_want boolean;
  v_ps int; v_take int;
  it record;
begin
  new.stock_taken := old.stock_taken;  -- only this trigger changes the flag
  if new.status = 'cancelled' then
    v_want := false;
  elsif new.payment_verified or new.status in ('processing','shipped','delivered','completed') then
    v_want := true;
  else
    v_want := old.stock_taken;  -- pending: keep whatever it holds
  end if;
  if v_want = old.stock_taken then return new; end if;

  for it in
    select oi.id, oi.product_id, oi.variant_id, oi.quantity, oi.product_stock_taken, p.name
    from public.order_items oi join public.products p on p.id = oi.product_id
    where oi.order_id = new.id
    order by oi.product_id, oi.variant_id nulls first
  loop
    if v_want then
      if it.variant_id is not null then
        update public.product_colors set stock = stock - it.quantity
          where id = it.variant_id and stock >= it.quantity;
        if not found then raise exception 'not enough stock for %', it.name; end if;
        select stock into v_ps from public.products where id = it.product_id for update;
        v_take := least(v_ps, it.quantity);
      else
        v_take := it.quantity;
        perform 1 from public.products where id = it.product_id and stock >= it.quantity for update;
        if not found then raise exception 'not enough stock for %', it.name; end if;
      end if;
      update public.products set stock = stock - v_take, sold = sold + it.quantity where id = it.product_id;
      update public.order_items set product_stock_taken = v_take where id = it.id;
    else
      if it.variant_id is not null then
        update public.product_colors set stock = stock + it.quantity where id = it.variant_id;
      end if;
      update public.products
        set stock = stock + coalesce(it.product_stock_taken, it.quantity), sold = greatest(sold - it.quantity, 0)
        where id = it.product_id;
      update public.order_items set product_stock_taken = null where id = it.id;
    end if;
  end loop;

  new.stock_taken := v_want;
  return new;
end $$;
revoke all on function public.orders_sync_stock() from public, anon, authenticated;

drop trigger if exists orders_sync_stock on public.orders;
create trigger orders_sync_stock before update on public.orders
  for each row execute function public.orders_sync_stock();

-- Cancel pending, unverified orders without a payment proof that are older than p_age.
create or replace function public.expire_pending_orders(p_age interval default interval '48 hours')
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.orders set status = 'cancelled'
    where status = 'pending' and not payment_verified and payment_proof_url is null
      and created_at < now() - p_age;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.expire_pending_orders(interval) from public, anon, authenticated;
grant execute on function public.expire_pending_orders(interval) to service_role;

-- Checkout: prices and stock come from the database, never from the browser. Takes no stock.
-- p_items: [{"product_id":1,"quantity":2,"variant_id":null}]
create or replace function public.create_order(
  p_name text, p_email text, p_phone text, p_payment_method text,
  p_payment_reference text, p_payment_proof_url text,
  p_delivery_option text, p_delivery_address text, p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_order_id text; v_total numeric(10,2) := 0; it jsonb;
  v_prod public.products%rowtype; v_var public.product_colors%rowtype;
  v_qty int; v_unit numeric(10,2);
  v_email text := btrim(p_email);
begin
  if p_name is null or length(p_name) not between 1 and 120 then raise exception 'invalid name'; end if;
  if v_email is null or length(v_email) not between 3 and 200 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid email';
  end if;
  if p_payment_method not in ('tng','bank_transfer','stripe','billplz') then raise exception 'invalid payment method'; end if;
  if p_delivery_option not in ('collection','delivery') then raise exception 'invalid delivery option'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'invalid items'; end if;

  -- Throttle: one checkout at a time, at most 3 orders per mailbox per hour and 30 site-wide per 10 minutes.
  perform pg_advisory_xact_lock(hashtext('public.create_order'));
  if (select count(*) from public.orders
      where public.normalize_email(customer_email) = public.normalize_email(v_email)
        and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.orders where created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'too many orders, please try again later';
  end if;

  perform public.expire_pending_orders();

  insert into public.orders (customer_name, customer_email, customer_phone, total_amount, payment_method,
    payment_reference, payment_proof_url, delivery_option, delivery_address)
  values (p_name, v_email, p_phone, 0, p_payment_method, p_payment_reference, p_payment_proof_url,
    p_delivery_option, p_delivery_address)
  returning id into v_order_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := (it->>'quantity')::int;
    if v_qty is null or v_qty not between 1 and 100 then raise exception 'invalid quantity'; end if;
    select * into v_prod from public.products where id = (it->>'product_id')::bigint and is_active;
    if not found then raise exception 'product not found'; end if;
    v_unit := v_prod.price;
    v_var := null;
    if it->>'variant_id' is not null then
      select * into v_var from public.product_colors
        where id = (it->>'variant_id')::bigint and product_id = v_prod.id and is_available;
      if not found then raise exception 'variant not found'; end if;
      if v_var.stock < v_qty then raise exception 'not enough stock for %', v_prod.name; end if;
      v_unit := v_unit + v_var.price_adjustment;
    elsif v_prod.stock < v_qty then
      raise exception 'not enough stock for %', v_prod.name;
    end if;
    insert into public.order_items (order_id, product_id, quantity, price, variant_id, variant_name, variant_price_adjustment)
    values (v_order_id, v_prod.id, v_qty, v_prod.price, v_var.id, v_var.color_name, coalesce(v_var.price_adjustment, 0));
    v_total := v_total + v_unit * v_qty;
  end loop;

  update public.orders set total_amount = v_total where id = v_order_id;
  return jsonb_build_object('id', v_order_id, 'total_amount', v_total);
end $$;
revoke all on function public.create_order(text,text,text,text,text,text,text,text,jsonb) from public;
grant execute on function public.create_order(text,text,text,text,text,text,text,text,jsonb) to anon, authenticated;

-- ---------- reviews: no personal data to visitors ----------

drop policy if exists "public read approved" on public.reviews;

create or replace function public.approved_reviews()
returns table (id bigint, author text, rating int, title text, comment text, photos jsonb,
               service_id bigint, is_verified boolean, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id,
         btrim(split_part(btrim(r.customer_name), ' ', 1) || ' ' ||
               coalesce(nullif(left(split_part(btrim(r.customer_name), ' ', 2), 1), '') || '.', '')),
         r.rating, r.title, r.comment, r.photos, r.service_id, r.is_verified, r.created_at
  from public.reviews r where r.is_approved
  order by r.created_at desc
$$;
revoke all on function public.approved_reviews() from public;
grant execute on function public.approved_reviews() to anon, authenticated;

-- ---------- my_bookings: the signed-in user's own bookings ----------

-- p_email is accepted for the existing client call and ignored: the caller's own account email decides,
-- and only once that email is confirmed (otherwise anyone could sign up with someone else's email).
create or replace function public.my_bookings(p_email text default null)
returns table (id bigint, service_name text, service_type text, vehicle_type text, date date,
               time_slot text, duration_minutes int, status text, notes text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, b.service_name, b.service_type, b.vehicle_type, b.date, b.time_slot, b.duration_minutes,
         b.status, b.notes, b.created_at
  from public.bookings b
  where (select auth.uid()) is not null
    and public.normalize_email(b.customer_email) =
        public.normalize_email((select u.email from auth.users u
                                where u.id = (select auth.uid()) and u.email_confirmed_at is not null))
  order by b.date desc, b.time_slot desc
$$;
revoke all on function public.my_bookings(text) from public;
grant execute on function public.my_bookings(text) to anon, authenticated;

-- ---------- visitor bookings and payment proofs: limits ----------

create index if not exists bookings_email_created_at_idx on public.bookings (public.normalize_email(customer_email), created_at);
create index if not exists bookings_created_at_idx on public.bookings (created_at);

-- Throttle visitor bookings in a trigger, so visitors cannot call the check themselves.
-- 3 per mailbox per hour and 30 site-wide per 10 minutes; admins and service_role are not limited.
create or replace function public.bookings_throttle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) in ('anon', 'authenticated') and not public.is_admin() then
    if (select count(*) from public.bookings
        where public.normalize_email(customer_email) = public.normalize_email(new.customer_email)
          and created_at > now() - interval '1 hour') >= 3
       or (select count(*) from public.bookings where created_at > now() - interval '10 minutes') >= 30 then
      raise exception 'too many bookings, please try again later';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.bookings_throttle() from public, anon, authenticated;

drop trigger if exists bookings_throttle on public.bookings;
create trigger bookings_throttle before insert on public.bookings
  for each row execute function public.bookings_throttle();

drop policy if exists "public submit" on public.bookings;
create policy "public submit" on public.bookings for insert to anon, authenticated
  with check (status = 'pending' and date >= current_date - 1
              and duration_minutes between 15 and 480);

create or replace function public.proof_upload_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select count(*) from storage.objects
          where bucket_id = 'payment-proofs' and created_at > now() - interval '10 minutes') < 30
$$;
revoke all on function public.proof_upload_allowed() from public;
grant execute on function public.proof_upload_allowed() to anon, authenticated;

drop policy if exists "public upload payment proof" on storage.objects;
create policy "public upload payment proof" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'payment-proofs' and (select public.proof_upload_allowed()));

-- Optional, owner decision: run expiry hourly with pg_cron as well (needs the pg_cron extension).
-- select cron.schedule('expire-pending-orders', '0 * * * *', $$select public.expire_pending_orders()$$);

commit;
