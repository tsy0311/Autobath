// Every table the migrations create has Row Level Security on, and visitors cannot read
// customer, order, payment or message data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, OPEN_DAY } from './db.mjs';

test('row level security is on for every public table', async () => {
  const db = await freshDb();
  const r = await db.query(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`
  );
  assert.deepEqual(r.rows, []);
});

test('visitors read nothing private', async () => {
  const db = await freshDb();
  await db.exec(`
    insert into public.customers (name, email) values ('C', 'c@example.com');
    insert into public.bookings (customer_name, customer_email, date, time_slot) values ('B', 'b@example.com', ${OPEN_DAY}, '10:00');
    insert into public.contact_messages (name, email, message) values ('M', 'm@example.com', 'hi');
    insert into public.orders (customer_name, customer_email, total_amount) values ('O', 'o@example.com', 1);
    insert into public.reviews (customer_name, customer_email, rating) values ('R', 'r@example.com', 5);
  `);
  for (const t of ['admins', 'customers', 'bookings', 'contact_messages', 'orders', 'order_items', 'loyalty_transactions', 'reviews']) {
    const r = await as(db, 'anon', `select * from public.${t}`);
    assert.equal(r.rows.length, 0, t);
  }
  await db.exec(`insert into storage.objects (bucket_id, name) values ('payment-proofs', 'r.png')`);
  const proofs = await as(db, 'anon', `select * from storage.objects where bucket_id = 'payment-proofs'`);
  assert.equal(proofs.rows.length, 0);
});
