// One bay: two active bookings on a date never overlap, and keep a 15-minute buffer. This holds for
// visitors, who cannot read bookings, and visitors still learn nothing about whose booking it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, OPEN_DAY } from './db.mjs';

const book = (db, role, slot, { duration = 60, email = 'a@example.com', day = OPEN_DAY } = {}) =>
  as(db, role, `insert into public.bookings (customer_name, customer_email, date, time_slot, duration_minutes) values ('Private Name', $1, ${day}, $2, $3)`, [email, slot, duration]);
const count = async (db) => (await db.query('select count(*)::int as n from public.bookings')).rows[0].n;

test('a second visitor cannot book an overlapping time', async () => {
  const db = await freshDb();
  await book(db, 'anon', '12:00');
  await assert.rejects(book(db, 'anon', '12:30', { email: 'b@example.com' }), (e) => {
    assert.equal(e.code, 'P0001');
    assert.equal(e.message, 'Time slot not available');
    // The error must not describe the other booking.
    assert.doesNotMatch(JSON.stringify({ ...e, message: e.message, query: '', params: [] }), /Private Name|a@example\.com/);
    return true;
  });
  assert.equal(await count(db), 1);
});

test('visitors: every overlap shape and the 15-minute buffer are enforced', async () => {
  const db = await freshDb();
  await book(db, 'anon', '14:00'); // 14:00-15:00
  for (const [slot, duration] of [['14:00', 60], ['13:30', 60], ['13:30', 120], ['14:15', 30], ['15:14', 30], ['13:00', 46]]) {
    await assert.rejects(book(db, 'anon', slot, { duration, email: 'b@example.com' }), /Time slot not available/, `${slot} ${duration}`);
  }
  await book(db, 'anon', '15:15', { duration: 30, email: 'c@example.com' });
  await book(db, 'anon', '13:00', { duration: 45, email: 'd@example.com' });
  await book(db, 'anon', '14:00', { email: 'e@example.com', day: `(${OPEN_DAY} + 7)` });
  assert.equal(await count(db), 4);
});

test('a cancelled booking frees its slot, and cannot be restored over a new one', async () => {
  const db = await freshDb();
  await book(db, 'anon', '12:00');
  await as(db, 'authenticated', `update public.bookings set status = 'cancelled'`);
  await book(db, 'anon', '12:00', { email: 'b@example.com' });
  await assert.rejects(as(db, 'authenticated', `update public.bookings set status = 'confirmed' where status = 'cancelled'`), /Time slot not available/);
});

test('the table itself refuses overlaps when the trigger does not run', async () => {
  const db = await freshDb();
  await db.exec('alter table public.bookings disable trigger bookings_check_overlap');
  await book(db, 'anon', '12:00');
  await assert.rejects(book(db, 'anon', '13:14', { email: 'b@example.com' }), (e) => {
    assert.equal(e.code, '23P01');
    assert.equal(e.detail, 'Key conflicts with existing key.'); // Postgres hides the values from visitors
    return true;
  });
  await book(db, 'anon', '13:15', { email: 'b@example.com' });
  await db.exec(`update public.bookings set status = 'cancelled'`);
  await book(db, 'anon', '12:00', { email: 'c@example.com' });
});

test('visitors cannot call the check or read bookings', async () => {
  const db = await freshDb();
  await book(db, 'anon', '12:00');
  const f = (await db.query(`select prosecdef, proconfig,
      has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
    from pg_proc where oid = 'public.bookings_check_overlap()'::regprocedure`)).rows[0];
  assert.deepEqual(f, { prosecdef: true, proconfig: ['search_path=""'], anon: false, auth: false });
  assert.equal((await as(db, 'anon', 'select * from public.bookings')).rows.length, 0);
  await assert.rejects(as(db, 'anon', 'insert into public.bookings (customer_name, customer_email, date, time_slot) values (\'B\', \'b@example.com\', ' + OPEN_DAY + ', \'18:00\') returning *'), /row-level security/);
});
