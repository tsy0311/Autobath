// Fixes from the independent review of 668af15 (B1-B4 and the non-blocking items).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, ADMIN } from './db.mjs';

async function seed(db, { stock = 5, vstock = 3 } = {}) {
  const pid = (await db.query(`insert into public.products (name, price, stock) values ('Brush', 10, $1) returning id`, [stock])).rows[0].id;
  const vid = (await db.query(`insert into public.product_colors (product_id, color_name, stock) values ($1, 'Red', $2) returning id`, [pid, vstock])).rows[0].id;
  return { pid, vid };
}
const order = (db, email, items, proof = null) =>
  as(db, 'anon', `select public.create_order('Ann', $1, null, 'tng', null, $3, 'collection', null, $2::jsonb) as r`, [email, JSON.stringify(items), proof]).then((r) => r.rows[0].r);
const stockOf = async (db, pid) => (await db.query('select stock from public.products where id = $1', [pid])).rows[0].stock;
const vstockOf = async (db, vid) => (await db.query('select stock from public.product_colors where id = $1', [vid])).rows[0].stock;
const admin = (db, sql, p) => as(db, 'authenticated', sql, p);

test('B1: cancelling a payment-verified order returns its stock, exactly once', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const a = await order(db, 'a@example.com', [{ product_id: pid, quantity: 2 }]);
  await admin(db, `update public.orders set payment_verified = true, status = 'processing' where id = $1`, [a.id]);
  assert.equal(await stockOf(db, pid), 3);
  await admin(db, `update public.orders set status = 'cancelled' where id = $1`, [a.id]);
  assert.equal(await stockOf(db, pid), 5);
  await admin(db, `update public.orders set status = 'cancelled' where id = $1`, [a.id]);
  assert.equal(await stockOf(db, pid), 5);
  // verified but still pending (webhook), then cancelled
  const b = await order(db, 'b@example.com', [{ product_id: pid, quantity: 1 }]);
  await as(db, 'service_role', `update public.orders set payment_verified = true where id = $1`, [b.id]);
  assert.equal(await stockOf(db, pid), 4);
  await as(db, 'service_role', `update public.orders set status = 'cancelled' where id = $1`, [b.id]);
  assert.equal(await stockOf(db, pid), 5);
});

test('B2: per-email throttle sees through case, spaces, plus tags and gmail dots', async () => {
  const db = await freshDb();
  const { pid } = await seed(db, { stock: 50 });
  const it = [{ product_id: pid, quantity: 1 }];
  await order(db, 's+1@example.com', it);
  await order(db, ' S@Example.com ', it);
  await order(db, 's+2@example.com', it);
  await assert.rejects(order(db, 's+3@example.com', it), /too many orders/i);
  await order(db, 'j.o.e@gmail.com', it);
  await order(db, 'joe+x@googlemail.com', it);
  await order(db, 'JOE@gmail.com', it);
  await assert.rejects(order(db, 'jo.e@gmail.com', it), /too many orders/i);
  await assert.rejects(order(db, 'not-an-email', it), /invalid email/i);
});

test('B3: visitors read no personal review data; approved reviews come from approved_reviews()', async () => {
  const db = await freshDb();
  await db.exec(`insert into public.reviews (customer_name, customer_email, rating, title, is_approved) values ('Ann Lee', 'ann@example.com', 5, 'Great', true), ('Bob', 'bob@example.com', 4, 'Hidden', false)`);
  assert.equal((await as(db, 'anon', 'select * from public.reviews')).rows.length, 0);
  const r = (await as(db, 'anon', 'select * from public.approved_reviews()')).rows;
  assert.equal(r.length, 1);
  assert.equal(r[0].title, 'Great');
  for (const k of ['customer_email', 'customer_id', 'booking_id', 'customer_name']) assert.ok(!(k in r[0]), k);
  assert.equal(r[0].author, 'Ann L.');
  // admin still sees everything
  assert.equal((await admin(db, 'select * from public.reviews')).rows.length, 2);
});

test('B4: my_bookings returns only the signed-in user\'s own bookings, nothing to visitors', async () => {
  const db = await freshDb();
  await db.exec(`update auth.users set email = 'owner@example.com', email_confirmed_at = now() where id = '${ADMIN}';
    insert into public.bookings (customer_name, customer_email, date, time_slot) values
      ('O', 'Owner@Example.com', current_date, '10:00'), ('X', 'other@example.com', current_date, '11:00');`);
  assert.equal((await as(db, 'anon', `select * from public.my_bookings('other@example.com')`)).rows.length, 0);
  const mine = (await admin(db, `select * from public.my_bookings('other@example.com')`)).rows;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].time_slot, '10:00');
  assert.ok(!('customer_email' in mine[0]) && !('customer_phone' in mine[0]));
});

test('N2: returning stock gives back what was taken, not more', async () => {
  const db = await freshDb();
  const { pid, vid } = await seed(db, { stock: 1, vstock: 3 });
  const a = await order(db, 'a@example.com', [{ product_id: pid, quantity: 2, variant_id: vid }]);
  await admin(db, `update public.orders set status = 'processing' where id = $1`, [a.id]);
  assert.equal(await stockOf(db, pid), 0);
  assert.equal(await vstockOf(db, vid), 1);
  await admin(db, `update public.orders set status = 'cancelled' where id = $1`, [a.id]);
  assert.equal(await stockOf(db, pid), 1);
  assert.equal(await vstockOf(db, vid), 3);
});

test('N3: orders with an uploaded payment proof do not expire', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const a = await order(db, 'a@example.com', [{ product_id: pid, quantity: 1 }], 'payment-proofs/r.png');
  await db.query(`update public.orders set created_at = now() - interval '72 hours' where id = $1`, [a.id]);
  assert.equal((await as(db, 'service_role', 'select public.expire_pending_orders() as n')).rows[0].n, 0);
});

test('N7: bookings have a sane duration and are throttled', async () => {
  const db = await freshDb();
  const ins = (email, dur = 60, slot = '10:00') =>
    as(db, 'anon', `insert into public.bookings (customer_name, customer_email, date, time_slot, duration_minutes) values ('B', $1, current_date + 1, $3, $2)`, [email, dur, slot]);
  await assert.rejects(ins('a@example.com', 100000), /row-level security|check constraint/);
  await ins('b+1@example.com');
  await ins('B@example.com', 60, '11:00');
  await ins('b+2@example.com', 60, '12:00');
  await assert.rejects(ins('b@example.com', 60, '13:00'), /too many bookings/);
});

test('N7: payment proof uploads have a site-wide cap', async () => {
  const db = await freshDb();
  await db.query(`insert into storage.objects (bucket_id, name) select 'payment-proofs', 'p' || g from generate_series(1, 30) g`);
  await assert.rejects(as(db, 'anon', `insert into storage.objects (bucket_id, name) values ('payment-proofs', 'x.png')`), /row-level security/);
});

test('N6: every security definer function in public pins an empty search_path', async () => {
  const db = await freshDb();
  const r = await db.query(`select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef`);
  assert.ok(r.rows.length >= 5);
  for (const f of r.rows) assert.deepEqual(f.proconfig, ['search_path=""'], f.proname);
});

test('C1: my_bookings returns nothing until the account email is confirmed', async () => {
  const db = await freshDb();
  await db.exec(`update auth.users set email = 'victim@example.com', email_confirmed_at = null where id = '${ADMIN}';
    insert into public.bookings (customer_name, customer_email, date, time_slot) values ('V', 'victim@example.com', current_date, '10:00');`);
  assert.equal((await as(db, 'authenticated', `select * from public.my_bookings(null)`)).rows.length, 0);
  await db.exec(`update auth.users set email_confirmed_at = now() where id = '${ADMIN}'`);
  assert.equal((await as(db, 'authenticated', `select * from public.my_bookings(null)`)).rows.length, 1);
});

test('C3: visitors cannot probe the booking throttle; admins are not throttled', async () => {
  const db = await freshDb();
  await assert.rejects(as(db, 'anon', `select public.booking_allowed('a@example.com')`), /permission denied|does not exist/);
  for (let i = 0; i < 5; i++)
    await as(db, 'authenticated', `insert into public.bookings (customer_name, customer_email, date, time_slot) values ('B', 'walkin@example.com', current_date + 1, $1)`, [`${10 + i}:00`]);
});
