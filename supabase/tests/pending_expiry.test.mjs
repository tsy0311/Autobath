import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as } from './db.mjs';
const TODAY = "(now() at time zone 'Asia/Kuala_Lumpur')::date";
const openDay = (n) => `(${TODAY} + ${n} + case when extract(dow from ${TODAY} + ${n}) = 2 then 1 else 0 end)`;
const book = (db, email, day = openDay(3), extra = '') =>
  as(db, 'anon', `insert into public.bookings(customer_name,customer_email,date,time_slot${extra ? ',created_at,expires_at' : ''}) values ('Test',$1,${day},'12:00'${extra})`, [email]);
test('visitor horizon and server-owned hold timestamps', async () => {
  const db = await freshDb();
  await assert.rejects(book(db, 'late@example.com', openDay(61)), /60 days/);
  await assert.rejects(book(db, 'past@example.com', openDay(-2)), /60 days/);
  await book(db,'valid@example.com',openDay(3),",now()-interval '10 days',now()+interval '90 days'");
  const r = (await db.query("select created_at >= now()-interval '1 minute' as recent, expires_at <= now()+interval '24 hours', expires_at > now() as active from public.bookings")).rows[0];
  assert.deepEqual(Object.values(r), [true,true,true]);
  await db.close();
});
test('expired holds disappear from availability and release exclusion constraint while confirmed holds survive', async () => {
  const db = await freshDb();
  await book(db,'old@example.com');
  await db.exec("update public.bookings set expires_at=now()-interval '1 second'");
  assert.equal((await as(db,'anon',`select * from public.booked_slots(${openDay(3)})`)).rows.length,0);
  await assert.rejects(as(db,'authenticated',"update public.bookings set status='confirmed'"),/expired/);
  await book(db,'new@example.com');
  assert.deepEqual((await db.query('select status from public.bookings order by id')).rows.map(r=>r.status),['cancelled','pending']);
  await as(db,'authenticated',"update public.bookings set status='confirmed' where status='pending'");
  await db.exec("update public.bookings set expires_at=now()-interval '1 second' where status='confirmed'");
  assert.equal((await as(db,'anon',`select * from public.booked_slots(${openDay(3)})`)).rows.length,1);
  await assert.rejects(book(db,'another@example.com'),/Time slot not available/);
  await db.close();
});

test('untrusted submissions cannot spoof timestamps to avoid throttles', async () => {
  const db = await freshDb();
  try {
    for (const [table, columns, values] of [
      ['contact_messages', 'name,email,message', "'Example','x@example.com','hello'"],
      ['reviews', 'customer_name,customer_email,rating', "'Example','x@example.com',5"]
    ]) {
      for (let i=0;i<3;i++) await as(db,'anon',`insert into public.${table}(${columns},created_at) values (${values},now()-interval '1 year')`);
      await assert.rejects(as(db,'anon',`insert into public.${table}(${columns}) values (${values})`),/too many submissions/);
    }
  } finally { await db.close(); }
});
test('expiry maintenance is not accessible to visitors', async () => {
  const db = await freshDb();
  try {
    await book(db,'cleanup@example.com');
    await db.exec("update public.bookings set expires_at=now()-interval '1 second'");
    await assert.rejects(as(db,'anon','select public.expire_booking_holds()'),/permission denied/);
    assert.equal((await as(db,'service_role','select public.expire_booking_holds() as n')).rows[0].n,1);
  } finally { await db.close(); }
});
test('migration leaves historical pending bookings unchanged', async () => {
  const { migration, MIGRATIONS } = await import('./db.mjs');
  const hold = MIGRATIONS.findIndex((f) => f.includes('_0005_'));
  const db = await freshDb({upTo:hold});
  try {
    await as(db,'anon',`insert into public.bookings(customer_name,customer_email,date,time_slot,created_at) values ('Legacy','legacy@example.com',${openDay(3)},'13:00',now()-interval '5 days')`);
    await db.exec(migration(MIGRATIONS[hold]));
    assert.deepEqual((await db.query('select status,expires_at from public.bookings')).rows,[{status:'pending',expires_at:null}]);
    assert.equal((await as(db,'service_role','select public.expire_booking_holds() as n')).rows[0].n,0);
    assert.equal((await as(db,'anon',`select * from public.booked_slots(${openDay(3)})`)).rows.length,1);
  } finally { await db.close(); }
});
