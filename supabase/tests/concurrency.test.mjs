// Concurrency on a real Postgres (PGlite has one connection, so it cannot race).
// Skipped unless AUTOBATH_TEST_PG_URL points at an EMPTY throwaway database, and `npm i --no-save pg`.
// Example: AUTOBATH_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/autobath_test npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRELUDE, migration } from './db.mjs';

const url = process.env.AUTOBATH_TEST_PG_URL;

test('two admins confirming orders for the last unit at once: exactly one wins, stock never negative', { skip: !url && 'AUTOBATH_TEST_PG_URL not set' }, async () => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  try {
    await pool.query(PRELUDE);
    for (const f of ['0001_init.sql', '0002_shopee_catalogue_sync.sql', '0003_order_stock_on_confirm.sql']) await pool.query(migration(f));
    const pid = (await pool.query(`insert into public.products (name, price, stock) values ('Last', 10, 1) returning id`)).rows[0].id;
    const mk = async (email) =>
      (await pool.query(`select public.create_order('A', $1, null, 'tng', null, null, 'collection', null, $2::jsonb) as r`,
        [email, JSON.stringify([{ product_id: pid, quantity: 1 }])])).rows[0].r.id;
    const ids = [await mk('a@example.com'), await mk('b@example.com')];
    const confirm = (id) => pool.query(`update public.orders set status = 'processing' where id = $1`, [id]);
    const res = await Promise.allSettled(ids.map(confirm));
    assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(res.find((r) => r.status === 'rejected').reason.message, /not enough stock/);
    assert.equal((await pool.query('select stock from public.products where id = $1', [pid])).rows[0].stock, 0);
    // the same order confirmed twice at once takes stock once
    await pool.query('update public.products set stock = 2 where id = $1', [pid]);
    const id = await mk('c@example.com');
    await Promise.all([confirm(id), confirm(id), pool.query(`update public.orders set payment_verified = true where id = $1`, [id])]);
    assert.equal((await pool.query('select stock from public.products where id = $1', [pid])).rows[0].stock, 1);
    // parallel checkouts from one mailbox respect the throttle
    const tries = await Promise.allSettled(['d+1', 'd+2', 'd+3', 'd+4', 'd+5'].map((e) => mk(e + '@example.com')));
    assert.equal(tries.filter((r) => r.status === 'fulfilled').length, 3);
  } finally {
    await pool.end();
  }
});
