-- AUTOBATH schema for Supabase (Postgres). Row Level Security is ON for every table.
-- Visitors can read the catalog and create bookings/messages/reviews; orders go through create_order().
-- Everything else needs an admin (a row in public.admins for the signed-in Supabase Auth user).

create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;

create table public.categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  description text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id bigint generated always as identity primary key,
  name text not null,
  description text,
  price numeric(10,2) not null check (price >= 0),
  image_url text,
  category text,
  brand text,
  stock int not null default 0 check (stock >= 0),
  sold int not null default 0,
  shopee_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_images (
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products(id) on delete cascade,
  image_url text not null,
  alt_text text,
  sort_order int not null default 0,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.product_colors (
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products(id) on delete cascade,
  color_name text not null,
  color_code text,
  color_image_url text,
  price_adjustment numeric(10,2) not null default 0,
  stock int not null default 0 check (stock >= 0),
  is_available boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table public.services (
  id bigint generated always as identity primary key,
  name text not null,
  description text,
  base_price numeric(10,2) not null check (base_price >= 0),
  duration_minutes int not null check (duration_minutes > 0),
  category text not null,
  vehicle_types jsonb,
  bike_type text,
  requirements jsonb,
  image_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.service_packages (
  id bigint generated always as identity primary key,
  name text not null,
  description text,
  base_price numeric(10,2) not null check (base_price >= 0),
  duration_minutes int not null check (duration_minutes > 0),
  vehicle_type text,
  services jsonb,
  discount_percentage numeric(5,2) not null default 0,
  image_url text,
  is_popular boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_bundles (
  id bigint generated always as identity primary key,
  name text not null,
  description text,
  bundle_price numeric(10,2) not null check (bundle_price >= 0),
  individual_price numeric(10,2) not null,
  savings numeric(10,2) not null,
  products jsonb,
  image_url text,
  is_popular boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id bigint generated always as identity primary key,
  name text not null,
  email text not null unique,
  phone text,
  address text,
  vehicle_make text,
  vehicle_model text,
  vehicle_year int,
  vehicle_color text,
  loyalty_points int not null default 0,
  loyalty_tier text not null default 'Bronze',
  total_spent numeric(10,2) not null default 0,
  last_service_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.bookings (
  id bigint generated always as identity primary key,
  customer_name text not null check (char_length(customer_name) between 1 and 120),
  customer_email text not null check (char_length(customer_email) between 3 and 200),
  customer_phone text check (char_length(customer_phone) <= 40),
  service_name text,
  date date not null,
  time_slot text not null check (char_length(time_slot) <= 20),
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled','completed')),
  notes text check (char_length(notes) <= 1000),
  vehicle_type text,
  service_type text,
  package_id bigint references public.service_packages(id) on delete set null,
  service_id bigint references public.services(id) on delete set null,
  duration_minutes int not null default 60,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.orders (
  id text primary key default ('AB-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 10))),
  customer_name text not null,
  customer_email text not null,
  customer_phone text,
  total_amount numeric(10,2) not null check (total_amount >= 0),
  status text not null default 'pending',
  payment_method text not null default 'tng',
  payment_reference text,
  payment_proof_url text,
  payment_verified boolean not null default false,
  payment_verified_by text,
  payment_verified_at timestamptz,
  delivery_option text not null default 'collection',
  delivery_address text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id text not null references public.orders(id) on delete cascade,
  product_id bigint not null references public.products(id),
  quantity int not null check (quantity > 0),
  price numeric(10,2) not null,
  variant_id bigint references public.product_colors(id),
  variant_name text,
  variant_price_adjustment numeric(10,2) not null default 0
);

create table public.contact_messages (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (char_length(email) between 3 and 200),
  phone text check (char_length(phone) <= 40),
  service_type text check (char_length(service_type) <= 80),
  message text not null check (char_length(message) between 1 and 3000),
  status text not null default 'unread' check (status in ('unread','read','replied')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.reviews (
  id bigint generated always as identity primary key,
  customer_id bigint references public.customers(id) on delete set null,
  customer_name text not null check (char_length(customer_name) between 1 and 120),
  customer_email text not null check (char_length(customer_email) between 3 and 200),
  service_id bigint references public.services(id) on delete set null,
  booking_id bigint references public.bookings(id) on delete set null,
  rating int not null check (rating between 1 and 5),
  title text check (char_length(title) <= 150),
  comment text check (char_length(comment) <= 2000),
  photos jsonb,
  is_verified boolean not null default false,
  is_approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.loyalty_transactions (
  id bigint generated always as identity primary key,
  customer_id bigint not null references public.customers(id) on delete cascade,
  transaction_type text not null check (transaction_type in ('earn','redeem','adjustment')),
  points int not null,
  description text,
  order_id text references public.orders(id) on delete set null,
  booking_id bigint references public.bookings(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on public.product_images (product_id);
create index on public.product_colors (product_id);
create index on public.order_items (order_id);
create index on public.order_items (product_id);
create index on public.bookings (date);
create index on public.bookings (package_id);
create index on public.bookings (service_id);
create index on public.reviews (service_id);
create index on public.reviews (booking_id);
create index on public.reviews (customer_id);
create index on public.loyalty_transactions (customer_id);
create index on public.loyalty_transactions (order_id);
create index on public.loyalty_transactions (booking_id);

do $$ declare t text; begin
  foreach t in array array['products','services','service_packages','product_bundles','customers','bookings','orders','contact_messages'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- Row Level Security: on everywhere, then explicit policies only.
do $$ declare t text; begin
  foreach t in array array['categories','products','product_images','product_colors','services','service_packages','product_bundles','customers','bookings','orders','order_items','contact_messages','reviews','loyalty_transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admin full access" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

create policy "admins read own row" on public.admins for select to authenticated using (user_id = (select auth.uid()));

-- Public catalog (read only)
create policy "public read" on public.categories for select to anon, authenticated using (is_active);
create policy "public read" on public.products for select to anon, authenticated using (is_active);
create policy "public read" on public.product_images for select to anon, authenticated using (true);
create policy "public read" on public.product_colors for select to anon, authenticated using (is_available);
create policy "public read" on public.services for select to anon, authenticated using (is_active);
create policy "public read" on public.service_packages for select to anon, authenticated using (is_active);
create policy "public read" on public.product_bundles for select to anon, authenticated using (is_active);
create policy "public read approved" on public.reviews for select to anon, authenticated using (is_approved);

-- Visitors can submit (never read back) bookings, messages and reviews
create policy "public submit" on public.bookings for insert to anon, authenticated
  with check (status = 'pending' and date >= current_date - 1);
create policy "public submit" on public.contact_messages for insert to anon, authenticated
  with check (status = 'unread');
create policy "public submit" on public.reviews for insert to anon, authenticated
  with check (is_approved = false and is_verified = false);

-- Booked time slots without any personal data (for the booking calendar)
create or replace function public.booked_slots(p_date date)
returns table (time_slot text, duration_minutes int)
language sql stable security definer set search_path = public as $$
  select b.time_slot, b.duration_minutes from public.bookings b
  where b.date = p_date and b.status <> 'cancelled'
$$;
revoke all on function public.booked_slots(date) from public;
grant execute on function public.booked_slots(date) to anon, authenticated;

-- Checkout: prices and stock come from the database, never from the browser.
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

  insert into public.orders (customer_name, customer_email, customer_phone, total_amount, payment_method,
    payment_reference, payment_proof_url, delivery_option, delivery_address)
  values (p_name, p_email, p_phone, 0, p_payment_method, p_payment_reference, p_payment_proof_url,
    p_delivery_option, p_delivery_address)
  returning id into v_order_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := (it->>'quantity')::int;
    if v_qty is null or v_qty not between 1 and 100 then raise exception 'invalid quantity'; end if;
    select * into v_prod from public.products where id = (it->>'product_id')::bigint and is_active for update;
    if not found then raise exception 'product not found'; end if;
    v_unit := v_prod.price;
    v_var := null;
    if it->>'variant_id' is not null then
      select * into v_var from public.product_colors
        where id = (it->>'variant_id')::bigint and product_id = v_prod.id and is_available for update;
      if not found then raise exception 'variant not found'; end if;
      if v_var.stock < v_qty then raise exception 'not enough stock for %', v_prod.name; end if;
      v_unit := v_unit + v_var.price_adjustment;
      update public.product_colors set stock = stock - v_qty where id = v_var.id;
    elsif v_prod.stock < v_qty then
      raise exception 'not enough stock for %', v_prod.name;
    end if;
    update public.products set stock = greatest(stock - v_qty, 0), sold = sold + v_qty where id = v_prod.id;
    insert into public.order_items (order_id, product_id, quantity, price, variant_id, variant_name, variant_price_adjustment)
    values (v_order_id, v_prod.id, v_qty, v_prod.price, v_var.id, v_var.color_name, coalesce(v_var.price_adjustment, 0));
    v_total := v_total + v_unit * v_qty;
  end loop;

  update public.orders set total_amount = v_total where id = v_order_id;
  return jsonb_build_object('id', v_order_id, 'total_amount', v_total);
end $$;
revoke all on function public.create_order(text,text,text,text,text,text,text,text,jsonb) from public;
grant execute on function public.create_order(text,text,text,text,text,text,text,text,jsonb) to anon, authenticated;

-- Storage: public product photos (admin upload), private payment receipts (anyone uploads, admin reads)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-images', 'product-images', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif']),
  ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy "admin manage product images" on storage.objects for all to authenticated
  using (bucket_id = 'product-images' and (select public.is_admin()))
  with check (bucket_id = 'product-images' and (select public.is_admin()));
create policy "public upload payment proof" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'payment-proofs');
create policy "admin read payment proofs" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and (select public.is_admin()));
