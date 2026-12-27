// Who can read contact messages: signed-in admins only. Local database, invented data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as } from './db.mjs';

const CUSTOMER = '00000000-0000-0000-0000-00000000c001';
const READ = 'select name from public.contact_messages';

test('admin reads contact messages; signed-in customer and anonymous visitor do not', async () => {
  const db = await freshDb();
  await db.exec(`
    insert into auth.users values ('${CUSTOMER}');
    insert into public.contact_messages (name, email, message) values ('Example', 'x@example.test', 'hello');
  `);
  assert.equal((await as(db, 'authenticated', READ)).rows.length, 1, 'admin');
  assert.equal((await as(db, 'anon', READ)).rows.length, 0, 'anonymous');
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${CUSTOMER}', true)`);
  const customer = await db.query(READ);
  await db.exec('rollback');
  assert.equal(customer.rows.length, 0, 'customer');
});
