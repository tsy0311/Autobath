-- Stock is taken when an order is confirmed, not when a visitor checks out (security finding F12).
--
-- Before: anonymous create_order() decremented stock for every pending order, with no limit,
-- so anyone could empty the shop's stock with unpaid orders.
-- After:
--   * create_order() checks stock but takes none, and is throttled (per email and site-wide).
--   * Stock is taken when an admin moves the order to processing/shipped/delivered/completed or
--     marks the payment verified. A payment webhook (service_role) doing the same update gets the
--     same result. If stock ran out meanwhile, that update fails with "not enough stock".
--   * Cancelling (or moving back to pending) an order that holds stock gives the stock back.
--   * Pending, unverified orders older than 48 hours are cancelled by expire_pending_orders(),
--     which every checkout also runs, so no schedule is required.
-- Draft for local review. Apply to the live project only after the owner approves it.
begin;

alter table public.orders
  add column if not exists stock_reserved boolean not null default false;

-- Existing orders were created by the old checkout, which already took stock for every order.
-- Confirmed ones keep holding it. Pending and cancelled ones are marked as holding none, and stock
-- is not changed here: the 2026-12-20 Shopee sync (0002) reset stock counts, so adding units back
-- could overstate stock. Review stock by hand if old pending orders are later cancelled.
update public.orders
  set stock_reserved = (payment_verified or status in ('processing','shipped','delivered','completed'));

create index if not exists orders_status_created_at_idx on public.orders (status, created_at);
create index if not exists orders_email_created_at_idx on public.orders (lower(customer_email), created_at);

-- Take or return stock when an order's status or payment state changes.
create or replace function public.orders_sync_stock() returns trigger
language plpgsql set search_path = public as $$
declare
  v_want boolean := new.payment_verified or new.status in ('processing','shipped','delivered','completed');
  it record;
begin
  new.stock_reserved := old.stock_reserved;  -- only this trigger changes the flag
  if v_want = old.stock_reserved then return new; end if;

  for it in
    select oi.product_id, oi.variant_id, oi.quantity, p.name
    from public.order_items oi join public.products p on p.id = oi.product_id
    where oi.order_id = new.id
    order by oi.product_id, oi.variant_id nulls first
  loop
    if v_want then
      if it.variant_id is not null then
        update public.product_colors set stock = stock - it.quantity
          where id = it.variant_id and stock >= it.quantity;
        if not found then raise exception 'not enough stock for %', it.name; end if;
        update public.products set stock = greatest(stock - it.quantity, 0), sold = sold + it.quantity
          where id = it.product_id;
      else
        update public.products set stock = stock - it.quantity, sold = sold + it.quantity
          where id = it.product_id and stock >= it.quantity;
        if not found then raise exception 'not enough stock for %', it.name; end if;
      end if;
    else
      if it.variant_id is not null then
        update public.product_colors set stock = stock + it.quantity where id = it.variant_id;
      end if;
      update public.products set stock = stock + it.quantity, sold = greatest(sold - it.quantity, 0)
        where id = it.product_id;
    end if;
  end loop;

  new.stock_reserved := v_want;
  return new;
end $$;
revoke all on function public.orders_sync_stock() from public, anon, authenticated;

drop trigger if exists orders_sync_stock on public.orders;
create trigger orders_sync_stock before update on public.orders
  for each row execute function public.orders_sync_stock();

-- Cancel pending, unverified orders that hold no stock and are older than p_age.
create or replace function public.expire_pending_orders(p_age interval default interval '48 hours')
returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.orders set status = 'cancelled'
    where status = 'pending' and not payment_verified and not stock_reserved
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
language plpgsql security definer set search_path = public as $$
declare
  v_order_id text; v_total numeric(10,2) := 0; it jsonb;
  v_prod public.products%rowtype; v_var public.product_colors%rowtype;
  v_qty int; v_unit numeric(10,2);
begin
  if p_name is null or length(p_name) not between 1 and 120 then raise exception 'invalid name'; end if;
  if p_email is null or length(p_email) not between 3 and 200 then raise exception 'invalid email'; end if;
  if p_payment_method not in ('tng','bank_transfer','stripe','billplz') then raise exception 'invalid payment method'; end if;
  if p_delivery_option not in ('collection','delivery') then raise exception 'invalid delivery option'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'invalid items'; end if;

  -- Throttle: one checkout at a time, at most 3 orders per email per hour and 30 site-wide per 10 minutes.
  perform pg_advisory_xact_lock(hashtext('public.create_order'));
  if (select count(*) from public.orders
      where lower(customer_email) = lower(p_email) and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.orders where created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'too many orders, please try again later';
  end if;

  perform public.expire_pending_orders();

  insert into public.orders (customer_name, customer_email, customer_phone, total_amount, payment_method,
    payment_reference, payment_proof_url, delivery_option, delivery_address)
  values (p_name, p_email, p_phone, 0, p_payment_method, p_payment_reference, p_payment_proof_url,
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

-- Optional, owner decision: run expiry hourly with pg_cron as well (needs the pg_cron extension).
-- select cron.schedule('expire-pending-orders', '0 * * * *', $$select public.expire_pending_orders()$$);

commit;
