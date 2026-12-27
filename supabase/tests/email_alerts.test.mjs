// Email alerts for new inquiries and orders. Local database, fake provider, invented data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, migration, MIGRATIONS, as, REPO } from './db.mjs';
import { handle } from '../functions/email-alert/handler.mjs';

const SECRET = 'test-webhook-secret';
const ENV = {
  EMAIL_ALERT_SECRET: SECRET,
  EMAIL_ALERT_TO: 'owner@example.test',
  ADMIN_URL: 'https://shop.example.test/admin/dev',
  RESEND_API_KEY: 'test-provider-key',
  SUPABASE_URL: 'https://db.example.test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'test-secret-key', other: 'test-other-key' }),
};
const CUSTOMER = ['Zed Customer', 'zed@example.test', '0123456789', 'private words'];
const INQUIRY = 'insert into public.contact_messages (name, email, phone, message) values ($1, $2, $3, $4)';
const ALERTS = MIGRATIONS.findIndex((f) => f.includes('_0006_'));
const ROLLBACK = readFileSync(new URL('supabase/rollbacks/20261227140000_0006_email_alerts.sql', `file://${REPO}`), 'utf8');
const SECRETS = `insert into vault.decrypted_secrets values
  ('email_alert_url', 'https://db.example.test/functions/v1/email-alert'), ('email_alert_secret', '${SECRET}')`;

async function setup({ db } = {}) {
  db ??= await freshDb();
  await db.exec(SECRETS);
  await db.exec(`insert into public.products (name, price, stock) values ('Wax', 10, 5)`);
  const sent = [];
  const logs = [];
  const provider = { status: 200, lose: false };
  const fetch = async (url, init) => {
    const rpc = url.match(/\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      assert.equal(init.headers.apikey, 'test-secret-key');
      assert.ok(!Object.keys(init.headers).some((h) => h.toLowerCase() === 'authorization'));
      const r = await as(db, 'service_role', `select public.${rpc[1]}($1) as v`, [JSON.parse(init.body).p_batch]);
      return Response.json(r.rows[0].v || null);
    }
    assert.equal(url, 'https://api.resend.com/emails');
    if (provider.status !== 200) return new Response('no', { status: provider.status });
    // Like Resend: a repeated idempotency key sends nothing new.
    const key = init.headers['Idempotency-Key'];
    if (!sent.some((m) => m.key === key)) sent.push({ key, ...JSON.parse(init.body) });
    if (provider.lose) throw new TypeError('connection lost');
    return Response.json({ id: 'x' });
  };
  const call = (body, headers = { 'x-alert-secret': SECRET }, env = ENV) =>
    handle(new Request('https://db.example.test/functions/v1/email-alert', { method: 'POST', headers, body: JSON.stringify(body) }),
      env, fetch, (line) => logs.push(line));
  const count = async (t) => (await db.query(`select count(*)::int as n from ${t}`)).rows[0].n;
  // One run of the cron job, then deliver what pg_net would have posted.
  const tick = async () => {
    await db.query('select public.send_email_alerts()');
    const { rows } = await db.query('delete from net.requests returning body, headers');
    const out = [];
    for (const r of rows) out.push((await call(r.body, r.headers)).status);
    return out;
  };
  // Let time pass for the alert bookkeeping.
  const wait = (span) => db.exec(`update public.email_alerts set posted_at = posted_at - interval '${span}',
    sent_at = sent_at - interval '${span}'`);
  const inquiry = () => as(db, 'anon', INQUIRY, CUSTOMER);
  const order = () => as(db, 'anon',
    `select public.create_order($1, $2, $3, 'tng', null, null, 'collection', null, '[{"product_id":1,"quantity":1}]')`,
    CUSTOMER.slice(0, 3));
  return { db, sent, logs, provider, call, tick, wait, inquiry, order, count };
}

test('one email per inquiry and per order within one run, with no customer data', async () => {
  const s = await setup();
  await s.inquiry();
  await s.tick();
  await s.order();
  await s.tick();
  assert.deepEqual(s.sent.map((m) => m.subject), ['AUTOBATH: new inquiry', 'AUTOBATH: new order']);
  for (const m of s.sent) {
    assert.deepEqual(m.to, ['owner@example.test']);
    assert.equal(m.from, 'onboarding@resend.dev');
    assert.match(m.text, /https:\/\/shop\.example\.test\/admin\/dev/);
    for (const v of [...CUSTOMER, 'AB-']) assert.ok(!JSON.stringify([m.subject, m.text]).includes(v), v);
  }
});

test('customer tables are not touched: no trigger, and inquiries and orders work without the alert parts', async () => {
  const s = await setup();
  const { rows } = await s.db.query(`select tgname from pg_trigger t join pg_proc p on p.oid = t.tgfoid
    where not tgisinternal and p.proname like '%email%alert%'`);
  assert.deepEqual(rows, []);
  await s.db.exec('drop table public.email_alerts; drop schema net cascade; drop schema vault cascade');
  await s.inquiry();
  await s.order();
  assert.equal(await s.count('public.contact_messages'), 1);
  assert.equal(await s.count('public.orders'), 1);
});

test('the job alone retries until sent, also after 23 hours and more', async () => {
  const s = await setup();
  s.provider.status = 500;
  await s.inquiry();
  assert.deepEqual(await s.tick(), [502]);
  assert.deepEqual(await s.tick(), [], 'not again within 5 minutes');
  await s.wait('30 hours');
  assert.deepEqual(await s.tick(), [502]);
  await s.wait('6 minutes');
  s.provider.status = 200;
  assert.deepEqual(await s.tick(), [200]);
  assert.equal(s.sent.length, 1);
  assert.equal(await s.count('public.email_alerts where sent_at is null'), 0);
  const log = s.logs.join('\n');
  assert.match(log, /provider status 500/);
  for (const v of [...CUSTOMER, ...Object.values(ENV)]) assert.ok(!log.includes(v), v);
});

test('a lost provider response does not send twice, nor does a repeated call', async () => {
  const s = await setup();
  s.provider.lose = true;
  await s.inquiry();
  await s.db.query('select public.send_email_alerts()');
  const { rows: [r] } = await s.db.query('delete from net.requests returning body');
  assert.equal((await s.call(r.body)).status, 502);
  s.provider.lose = false;
  await s.wait('6 minutes');
  await s.tick();
  assert.equal((await s.call(r.body)).status, 200);
  assert.equal(s.sent.length, 1);
});

test('a row whose alert cannot be written is alerted once writing works again', async () => {
  const s = await setup();
  await s.db.exec(`create function public.full_disk() returns trigger language plpgsql as
    $$ begin raise exception 'synthetic full storage' using errcode = '53100'; end $$;
    create trigger full_disk before insert on public.email_alerts for each row execute function public.full_disk()`);
  await s.inquiry();
  await assert.rejects(s.tick(), /synthetic full storage/);
  assert.equal(await s.count('public.contact_messages'), 1);
  await s.db.exec('drop trigger full_disk on public.email_alerts');
  await s.tick();
  assert.equal(s.sent.length, 1);
});

test('a flood stays under 100 emails in any 24 hours, drops nothing, and then a single inquiry is quick', async () => {
  const s = await setup();
  const at = [];
  // 26 hours, minute by minute, with a new row every minute and the visitor throttle off.
  await s.db.exec('alter table public.contact_messages disable trigger user');
  for (let minute = 0; minute < 26 * 60; minute++) {
    await s.db.query(INQUIRY, CUSTOMER);
    const before = s.sent.length;
    await s.tick();
    if (s.sent.length > before) at.push(minute);
    await s.wait('1 minute');
  }
  for (const m of at) assert.ok(at.filter((t) => t >= m && t < m + 24 * 60).length <= 88, `window from ${m}`);
  await s.wait('1 day');
  await s.tick();
  assert.equal(await s.count('public.email_alerts where sent_at is null'), 0);
  assert.equal(await s.count('public.email_alerts'), 26 * 60);
  const listed = s.sent.reduce((n, m) => n + (m.text.match(/^(- |Type: )inquiry/gm)?.length ?? 0), 0);
  assert.equal(listed, 26 * 60);
  assert.match(s.sent.at(-1).subject, /AUTOBATH: \d+ new inquiries and orders/);
  await s.wait('1 day');
  await s.inquiry();
  await s.tick();
  assert.equal(s.sent.at(-1).subject, 'AUTOBATH: new inquiry');
});

test('one email covers at most 500 rows; the rest follow', async () => {
  const s = await setup();
  await s.db.exec('alter table public.contact_messages disable trigger user');
  await s.db.exec(`insert into public.contact_messages (name, email, message)
    select 'n', 'n@example.test', 'm' from generate_series(1, 501)`);
  await s.tick();
  await s.tick();
  assert.deepEqual(s.sent.map((m) => m.subject), ['AUTOBATH: 500 new inquiries and orders', 'AUTOBATH: new inquiry']);
});

test('a strange date from a visitor does not block the email', async () => {
  const s = await setup();
  await as(s.db, 'anon', `insert into public.contact_messages (name, email, message, created_at)
    values ('n', 'n@example.test', 'm', 'infinity')`);
  assert.deepEqual(await s.tick(), [200]);
});

test('a quiet run makes no HTTP call, and so does a run before the Vault secrets exist', async () => {
  const s = await setup();
  await s.db.query('select public.send_email_alerts()');
  assert.equal(await s.count('net.requests'), 0);
  await s.db.exec('delete from vault.decrypted_secrets');
  await s.inquiry();
  await s.db.query('select public.send_email_alerts()');
  assert.equal(await s.count('net.requests'), 0);
  assert.equal(await s.count('public.email_alerts'), 0);
});

test('rows that exist before go-live get no alert', async () => {
  const db = await freshDb({ upTo: ALERTS });
  await db.query(INQUIRY, CUSTOMER);
  await db.exec(migration(MIGRATIONS[ALERTS]));
  const s = await setup({ db });
  await s.tick();
  assert.equal(s.sent.length, 0);
  await s.inquiry();
  await s.tick();
  assert.equal(s.sent.length, 1);
});

test('only the database may call the function or reach the alert data', async () => {
  const s = await setup();
  const body = { batch: '00000000-0000-0000-0000-000000000000' };
  for (const headers of [{}, { 'x-alert-secret': 'wrong' }, { authorization: 'Bearer anon-key' }])
    assert.equal((await s.call(body, headers)).status, 401);
  assert.equal((await s.call(body, { 'x-alert-secret': '' }, { ...ENV, EMAIL_ALERT_SECRET: '' })).status, 401);
  assert.equal((await s.call({ batch: 'x' })).status, 400);
  assert.equal((await s.call(body, undefined, { ...ENV, RESEND_API_KEY: undefined })).status, 500);
  for (const role of ['anon', 'authenticated']) {
    for (const sql of [`select public.get_email_alert_batch('${body.batch}')`,
      `select public.mark_email_alert_batch_sent('${body.batch}')`, 'select public.send_email_alerts()',
      'select * from public.email_alerts'])
      await assert.rejects(as(s.db, role, sql), /permission denied/, `${role} ${sql}`);
  }
});

test('the job is scheduled; rollback removes it and leaves inquiries and orders working', async () => {
  const s = await setup();
  const { rows } = await s.db.query('select jobname, schedule from cron.job order by jobname');
  assert.deepEqual(rows, [{ jobname: 'email-alerts-history-cleanup', schedule: '17 3 * * *' },
    { jobname: 'send-email-alerts', schedule: '* * * * *' }]);
  await s.db.exec(ROLLBACK);
  await s.inquiry();
  await s.order();
  assert.equal(await s.count('cron.job'), 0);
  const { rows: [r] } = await s.db.query(`select to_regclass('public.email_alerts') as t`);
  assert.equal(r.t, null);
});

test('a missing or broken secret key is "not configured", with no fall-back and nothing printed', async () => {
  const s = await setup();
  const body = { batch: '00000000-0000-0000-0000-000000000000' };
  for (const value of [undefined, '', 'sb_secret_bare', '{"default":"sb_secret_cut', '{"other":"sb_secret_other"}',
    '{"default":""}', '{"default":7}', 'null']) {
    const env = { ...ENV, SUPABASE_SECRET_KEYS: value, SUPABASE_SERVICE_ROLE_KEY: 'test-legacy-key' };
    const res = await s.call(body, undefined, env);
    assert.equal(res.status, 500, String(value));
    assert.equal(await res.text(), 'not configured');
  }
  assert.deepEqual([...new Set(s.logs)], ['email alert not configured: SUPABASE_SECRET_KEYS']);
});

test('the daily cleanup deletes only the send job\'s own runs older than 7 days', async () => {
  const s = await setup();
  await s.db.exec(`select cron.schedule('someone-else', '0 0 * * *', 'select 1')`);
  await s.db.exec(`insert into cron.job_run_details (jobid, command, status, start_time, end_time)
    select j.jobid, j.command, a.label, now() - a.age, case when a.ended then now() - a.age end
    from cron.job j cross join (values ('old', interval '8 days', true), ('old, never ended', interval '8 days', false),
      ('new', interval '6 days', true)) a(label, age, ended)`);
  // An old run of the send job under an earlier job number (undone, then run again).
  await s.db.exec(`insert into cron.job_run_details (jobid, command, status, start_time)
    values (999, 'select public.send_email_alerts()', 'old number', now() - interval '8 days')`);
  const { rows: [job] } = await s.db.query(`select command from cron.job where jobname = 'email-alerts-history-cleanup'`);
  await s.db.exec(job.command);
  const { rows } = await s.db.query(`select j.jobname, count(*)::int as n from cron.job_run_details d
    join cron.job j using (jobid) group by 1 order by 1`);
  assert.deepEqual(rows, [{ jobname: 'email-alerts-history-cleanup', n: 3 }, { jobname: 'send-email-alerts', n: 1 },
    { jobname: 'someone-else', n: 3 }]);
  assert.equal(await s.count('cron.job_run_details where jobid = 999'), 0);
});
