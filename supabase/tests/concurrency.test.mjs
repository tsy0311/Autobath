// Concurrency on a real Postgres (PGlite has one connection, so it cannot race).
// Skipped unless AUTOBATH_TEST_PG_URL points at an EMPTY throwaway database, and `npm i --no-save pg`.
// Example: AUTOBATH_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/autobath_test npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, PRELUDE, migration } from './db.mjs';

const url = process.env.AUTOBATH_TEST_PG_URL;

test('two admins confirming orders for the last unit at once: exactly one wins, stock never negative', { skip: !url && 'AUTOBATH_TEST_PG_URL not set' }, async () => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  try {
    await pool.query(PRELUDE);
    for (const f of MIGRATIONS) await pool.query(migration(f));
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

// Uses the database the test above set up (tests in one file run in order).
test('email alerts never delay a customer, and overlapping job runs do not pile up', { skip: !url && 'AUTOBATH_TEST_PG_URL not set' }, async () => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const holder = await pool.connect();
  const other = await pool.connect();
  const one = async (client, sql) => Object.values((await client.query(sql)).rows[0])[0];
  const inquiry = `insert into public.contact_messages (name, email, message) values ('n', 'n@example.test', 'm')`;
  try {
    await pool.query(`insert into vault.decrypted_secrets values
      ('email_alert_url', 'https://db.example.test/email-alert'), ('email_alert_secret', 'test')`);
    await other.query(`set statement_timeout = '1s'`);

    // The alert table locked: customers are unaffected.
    await holder.query('begin; lock table public.email_alerts in access exclusive mode');
    await other.query(inquiry);
    await other.query(`select public.create_order('A', 'z@example.com', null, 'tng', null, null, 'collection', null,
      jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where stock > 0 limit 1), 'quantity', 1)))`);
    await holder.query('rollback');

    // One run still open: a second returns at once, and only one email is posted.
    await holder.query('begin');
    assert.equal(await one(holder, 'select public.send_email_alerts()'), 1);
    assert.equal(await one(other, 'select public.send_email_alerts()'), 0);
    await holder.query('commit');
    assert.equal(await one(other, 'select public.send_email_alerts()'), 0);
    assert.equal(await one(pool, 'select count(*)::int from net.requests'), 1);
    assert.equal(await one(pool, 'select count(distinct batch_id)::int from public.email_alerts where sent_at is null'), 1);
  } finally {
    await holder.query('rollback');
    holder.release();
    other.release();
    await pool.end();
  }
});
