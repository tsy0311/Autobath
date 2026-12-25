// Order and stock rules (finding F12): checkout holds no stock, the admin confirm (or a payment
// webhook running as service_role) takes it, cancelling gives it back, anonymous checkout is
// throttled, and old pending orders expire.
// Run: cd supabase/tests && npm ci --ignore-scripts && npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as } from './db.mjs';

async function seed(db) {
  const p = await db.query(
    `insert into public.products (name, price, stock) values ('Test brush', 10, 5) returning id`
  );
  const pid = p.rows[0].id;
  const v = await db.query(
    `insert into public.product_colors (product_id, color_name, stock, price_adjustment) values ($1, 'Red', 3, 2) returning id`,
    [pid]
  );
  return { pid, vid: v.rows[0].id };
}

function order(db, { email = 'a@example.com', items }) {
  return as(
    db,
    'anon',
    `select public.create_order('Ann', $1, null, 'tng', null, null, 'collection', null, $2::jsonb) as r`,
    [email, JSON.stringify(items)]
  ).then((r) => r.rows[0].r);
}

async function stock(db, pid, vid) {
  const p = await db.query('select stock, sold from public.products where id = $1', [pid]);
  const v = vid ? await db.query('select stock from public.product_colors where id = $1', [vid]) : null;
  return { stock: p.rows[0].stock, sold: p.rows[0].sold, variant: v?.rows[0].stock };
}

test('anonymous checkout does not take stock', async () => {
  const db = await freshDb();
  const { pid, vid } = await seed(db);
  const o = await order(db, { items: [{ product_id: pid, quantity: 2 }, { product_id: pid, quantity: 1, variant_id: vid }] });
  assert.equal(Number(o.total_amount), 10 * 2 + 12);
  assert.deepEqual(await stock(db, pid, vid), { stock: 5, sold: 0, variant: 3 });
});

test('checkout still refuses more than is in stock', async () => {
  const db = await freshDb();
  const { pid, vid } = await seed(db);
  await assert.rejects(order(db, { items: [{ product_id: pid, quantity: 6 }] }), /not enough stock/);
  await assert.rejects(order(db, { items: [{ product_id: pid, quantity: 4, variant_id: vid }] }), /not enough stock/);
});

test('admin confirm takes stock once; later status changes do not take it again', async () => {
  const db = await freshDb();
  const { pid, vid } = await seed(db);
  const o = await order(db, { items: [{ product_id: pid, quantity: 2 }, { product_id: pid, quantity: 1, variant_id: vid }] });
  await as(db, 'authenticated', `update public.orders set status = 'processing' where id = $1`, [o.id]);
  assert.deepEqual(await stock(db, pid, vid), { stock: 2, sold: 3, variant: 2 });
  await as(db, 'authenticated', `update public.orders set status = 'shipped' where id = $1`, [o.id]);
  await as(db, 'authenticated', `update public.orders set status = 'completed' where id = $1`, [o.id]);
  assert.deepEqual(await stock(db, pid, vid), { stock: 2, sold: 3, variant: 2 });
});

test('verifying payment (admin page or webhook) takes stock', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const a = await order(db, { items: [{ product_id: pid, quantity: 1 }] });
  await as(db, 'authenticated', `update public.orders set payment_verified = true, status = 'processing' where id = $1`, [a.id]);
  const b = await order(db, { email: 'b@example.com', items: [{ product_id: pid, quantity: 1 }] });
  await as(db, 'service_role', `update public.orders set payment_verified = true where id = $1`, [b.id]);
  assert.equal((await stock(db, pid)).stock, 3);
});

test('confirm fails and changes nothing when stock ran out meanwhile', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const a = await order(db, { items: [{ product_id: pid, quantity: 4 }] });
  const b = await order(db, { email: 'b@example.com', items: [{ product_id: pid, quantity: 4 }] });
  await as(db, 'authenticated', `update public.orders set status = 'processing' where id = $1`, [a.id]);
  await assert.rejects(
    as(db, 'authenticated', `update public.orders set status = 'processing' where id = $1`, [b.id]),
    /not enough stock/
  );
  const row = await db.query('select status from public.orders where id = $1', [b.id]);
  assert.equal(row.rows[0].status, 'pending');
  assert.equal((await stock(db, pid)).stock, 1);
});

test('cancelling a confirmed order gives the stock back; cancelling a pending one changes nothing', async () => {
  const db = await freshDb();
  const { pid, vid } = await seed(db);
  const a = await order(db, { items: [{ product_id: pid, quantity: 1, variant_id: vid }] });
  await as(db, 'authenticated', `update public.orders set status = 'processing' where id = $1`, [a.id]);
  await as(db, 'authenticated', `update public.orders set status = 'cancelled' where id = $1`, [a.id]);
  assert.deepEqual(await stock(db, pid, vid), { stock: 5, sold: 0, variant: 3 });
  const b = await order(db, { items: [{ product_id: pid, quantity: 1 }] });
  await as(db, 'authenticated', `update public.orders set status = 'cancelled' where id = $1`, [b.id]);
  assert.deepEqual(await stock(db, pid, vid), { stock: 5, sold: 0, variant: 3 });
});

test('anonymous checkout is throttled per email', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  for (let i = 0; i < 3; i++) await order(db, { email: 'Spam@Example.com', items: [{ product_id: pid, quantity: 1 }] });
  await assert.rejects(order(db, { email: 'spam@example.com', items: [{ product_id: pid, quantity: 1 }] }), /too many orders/i);
  await order(db, { email: 'other@example.com', items: [{ product_id: pid, quantity: 1 }] });
});

test('anonymous checkout has a site-wide cap', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  await db.query(
    `insert into public.orders (customer_name, customer_email, total_amount)
     select 'x', 'bulk' || g || '@example.com', 0 from generate_series(1, 30) g`
  );
  await assert.rejects(order(db, { email: 'new@example.com', items: [{ product_id: pid, quantity: 1 }] }), /too many orders/i);
});

test('pending orders older than 48 hours expire; newer and confirmed ones stay', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const old = await order(db, { items: [{ product_id: pid, quantity: 1 }] });
  const fresh = await order(db, { email: 'b@example.com', items: [{ product_id: pid, quantity: 1 }] });
  const conf = await order(db, { email: 'c@example.com', items: [{ product_id: pid, quantity: 1 }] });
  await as(db, 'authenticated', `update public.orders set status = 'processing' where id = $1`, [conf.id]);
  await db.query(`update public.orders set created_at = now() - interval '49 hours' where id in ($1, $2)`, [old.id, conf.id]);
  const n = await as(db, 'service_role', 'select public.expire_pending_orders() as n');
  assert.equal(n.rows[0].n, 1);
  const rows = await db.query('select id, status from public.orders order by id');
  const st = Object.fromEntries(rows.rows.map((r) => [r.id, r.status]));
  assert.equal(st[old.id], 'cancelled');
  assert.equal(st[fresh.id], 'pending');
  assert.equal(st[conf.id], 'processing');
  assert.equal((await stock(db, pid)).stock, 4);
});

test('checkout expires stale pending orders on the way, so no schedule is required', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const old = await order(db, { items: [{ product_id: pid, quantity: 1 }] });
  await db.query(`update public.orders set created_at = now() - interval '49 hours' where id = $1`, [old.id]);
  await order(db, { email: 'b@example.com', items: [{ product_id: pid, quantity: 1 }] });
  const r = await db.query('select status from public.orders where id = $1', [old.id]);
  assert.equal(r.rows[0].status, 'cancelled');
});

test('visitors cannot expire orders, change orders or read them', async () => {
  const db = await freshDb();
  const { pid } = await seed(db);
  const o = await order(db, { items: [{ product_id: pid, quantity: 1 }] });
  await assert.rejects(as(db, 'anon', 'select public.expire_pending_orders()'), /permission denied/);
  const upd = await as(db, 'anon', `update public.orders set status = 'processing' where id = $1 returning id`, [o.id]);
  assert.equal(upd.rows.length, 0);
  const sel = await as(db, 'anon', 'select * from public.orders');
  assert.equal(sel.rows.length, 0);
  assert.equal((await stock(db, pid)).stock, 5);
});

test('existing orders: the old checkout already took their stock, so confirm takes none and cancel returns it', async () => {
  const db = await freshDb({ upTo: 3 });
  const { pid } = await seed(db);
  const mk = (status) =>
    as(db, 'anon', `select public.create_order('Ann', $1, null, 'tng', null, null, 'collection', null, $2::jsonb) as r`, [
      status + '@example.com',
      JSON.stringify([{ product_id: pid, quantity: 1 }]),
    ]).then(async (r) => {
      await db.query('update public.orders set status = $1 where id = $2', [status, r.rows[0].r.id]);
      return r.rows[0].r.id;
    });
  const ids = { pending: await mk('pending'), processing: await mk('processing'), cancelled: await mk('cancelled') };
  assert.equal((await stock(db, pid)).stock, 2); // the old checkout took stock for all three
  const { migration } = await import('./db.mjs');
  await db.exec(migration('20261225093432_0003_order_stock_on_confirm.sql'));
  const rows = await db.query('select id, stock_taken from public.orders');
  const res = Object.fromEntries(rows.rows.map((r) => [r.id, r.stock_taken]));
  assert.deepEqual(res, { [ids.pending]: true, [ids.processing]: true, [ids.cancelled]: false });
  assert.equal((await stock(db, pid)).stock, 2);
  // confirming the legacy pending order does not take its unit a second time
  await db.query(`update public.orders set status = 'processing' where id = $1`, [ids.pending]);
  assert.equal((await stock(db, pid)).stock, 2);
  // cancelling legacy orders that hold stock returns it
  await db.query(`update public.orders set status = 'cancelled' where id in ($1, $2)`, [ids.processing, ids.pending]);
  assert.equal((await stock(db, pid)).stock, 4);
});
