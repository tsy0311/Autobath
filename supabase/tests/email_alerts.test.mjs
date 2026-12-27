// Email alerts: one per new inquiry and order. Local database, fake provider, invented data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, as, REPO } from './db.mjs';
import { handle } from '../functions/email-alert/handler.mjs';

const SECRET = 'test-webhook-secret';
const ENV = {
  EMAIL_ALERT_SECRET: SECRET,
  EMAIL_ALERT_TO: 'owner@example.test',
  ADMIN_URL: 'https://shop.example.test/admin/dev',
  RESEND_API_KEY: 'test-provider-key',
  SUPABASE_URL: 'https://db.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
};
const CUSTOMER = ['Zed Customer', 'zed@example.test', '0123456789', 'private words'];

// Stand-ins for Supabase's pg_net and Vault, which PGlite does not have.
const STUBS = `
  create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
  insert into vault.decrypted_secrets values
    ('email_alert_url', 'https://db.example.test/functions/v1/email-alert'), ('email_alert_secret', '${SECRET}');
  create schema net; create table net.requests (id serial, url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as
    'insert into net.requests (url, body, headers) values ($1, $2, $4) returning id::bigint';
`;

async function setup() {
  const db = await freshDb();
  await db.exec(STUBS);
  await db.exec(`insert into public.products (name, price, stock) values ('Wax', 10, 5)`);
  const sent = [];
  const logs = [];
  const provider = { status: 200 };
  const fetch = async (url, init) => {
    const rpc = url.match(/\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      const { p_kind, p_row_id } = JSON.parse(init.body);
      const r = await as(db, 'service_role', `select public.${rpc[1]}($1, $2) as v`, [p_kind, p_row_id]);
      return Response.json(r.rows[0].v);
    }
    assert.equal(url, 'https://api.resend.com/emails');
    if (provider.status !== 200) return new Response('no', { status: provider.status });
    sent.push({ headers: init.headers, ...JSON.parse(init.body) });
    return Response.json({ id: 'x' });
  };
  const call = (body, headers = { 'x-alert-secret': SECRET }, env = ENV) =>
    handle(new Request('https://db.example.test/functions/v1/email-alert', { method: 'POST', headers, body: JSON.stringify(body) }),
      env, fetch, (line) => logs.push(line));
  // Deliver what pg_net would have posted.
  const deliver = async () => {
    const { rows } = await db.query('delete from net.requests returning body, headers');
    const out = [];
    for (const r of rows) out.push((await call(r.body, r.headers)).status);
    return out;
  };
  const inquiry = () => as(db, 'anon',
    'insert into public.contact_messages (name, email, phone, message) values ($1, $2, $3, $4)', CUSTOMER);
  const order = (items = '[{"product_id":1,"quantity":1}]') => as(db, 'anon',
    `select public.create_order($1, $2, $3, 'tng', null, null, 'collection', null, '${items}')`, CUSTOMER.slice(0, 3));
  const count = async (t) => (await db.query(`select count(*)::int as n from ${t}`)).rows[0].n;
  return { db, sent, logs, provider, call, deliver, inquiry, order, count };
}

test('one email per inquiry and per order, with no customer data', async () => {
  const s = await setup();
  await s.inquiry();
  await s.deliver();
  await s.order();
  await s.deliver();
  assert.deepEqual(s.sent.map((m) => m.subject), ['AUTOBATH: new inquiry', 'AUTOBATH: new order']);
  for (const m of s.sent) {
    assert.deepEqual(m.to, ['owner@example.test']);
    assert.equal(m.from, 'onboarding@resend.dev');
    assert.match(m.text, /https:\/\/shop\.example\.test\/admin\/dev/);
    for (const v of [...CUSTOMER, 'AB-']) assert.ok(!JSON.stringify([m.subject, m.text]).includes(v), v);
  }
});

test('a repeated call sends nothing', async () => {
  const s = await setup();
  await s.inquiry();
  const { rows: [r] } = await s.db.query('select body from net.requests');
  await s.deliver();
  assert.equal((await s.call(r.body)).status, 200);
  await s.db.exec(`update public.email_alerts set claimed_at = now() - interval '1 hour'`);
  await s.call(r.body);
  assert.equal(s.sent.length, 1);
});

test('provider error keeps the row, is retried later with the same key, and logs nothing private', async () => {
  const s = await setup();
  s.provider.status = 500;
  await s.inquiry();
  assert.deepEqual(await s.deliver(), [502]);
  await s.order();
  assert.deepEqual(await s.deliver(), [502]);
  assert.equal(await s.count('public.contact_messages'), 1);
  assert.equal(await s.count('public.orders'), 1);
  assert.equal(await s.count('public.email_alerts where sent_at is null'), 2);
  await s.db.query('select public.send_email_alerts()');
  assert.equal(await s.count('net.requests'), 0, 'cooling down for 5 minutes');

  s.provider.status = 200;
  await s.db.exec(`update public.email_alerts set claimed_at = now() - interval '6 minutes'`);
  await s.db.query('select public.send_email_alerts()');
  await s.deliver();
  assert.equal(s.sent.length, 2);
  assert.match(s.sent[0].headers['Idempotency-Key'], /^email-alert\/(inquiry|order)\//);
  const log = s.logs.join('\n');
  assert.match(log, /provider status 500/);
  for (const v of [...CUSTOMER, ...Object.values(ENV)]) assert.ok(!log.includes(v), v);
});

test('no retry after 23 hours, when the provider would no longer drop a duplicate', async () => {
  const s = await setup();
  await s.inquiry();
  await s.db.exec(`update public.email_alerts set first_attempt_at = now() - interval '24 hours', claimed_at = now() - interval '24 hours'`);
  await s.deliver();
  assert.equal(s.sent.length, 0);
});

test('only the database may call the function or read and claim alerts', async () => {
  const s = await setup();
  await s.inquiry();
  const body = { kind: 'inquiry', id: '1' };
  for (const headers of [{}, { 'x-alert-secret': 'wrong' }, { authorization: 'Bearer anon-key' }])
    assert.equal((await s.call(body, headers)).status, 401);
  assert.equal((await s.call(body, { 'x-alert-secret': '' }, { ...ENV, EMAIL_ALERT_SECRET: '' })).status, 401);
  assert.equal(s.sent.length, 0);
  for (const role of ['anon', 'authenticated']) {
    for (const sql of [`select public.claim_email_alert('inquiry', '1')`, `select public.mark_email_alert_sent('inquiry', '1')`, 'select public.send_email_alerts()'])
      await assert.rejects(as(s.db, role, sql), /permission denied/, `${role} ${sql}`);
    await assert.rejects(as(s.db, role, 'select * from public.email_alerts'), /permission denied/, role);
  }
});

test('a broken alert path or a failed checkout never costs or invents a row', async () => {
  const s = await setup();
  await assert.rejects(s.order('[{"product_id":999,"quantity":1}]'), /product not found/);
  assert.equal(await s.count('public.email_alerts'), 0);
  assert.equal(await s.count('net.requests'), 0);
  await s.db.exec('drop schema net cascade; drop schema vault cascade');
  await s.inquiry();
  await s.order();
  assert.equal(await s.count('public.contact_messages'), 1);
  assert.equal(await s.count('public.orders'), 1);
  assert.equal(await s.count('public.email_alerts'), 2);
});

test('missing configuration does not use up the alert', async () => {
  const s = await setup();
  await s.inquiry();
  const res = await s.call({ kind: 'inquiry', id: '1' }, undefined, { ...ENV, RESEND_API_KEY: undefined });
  assert.equal(res.status, 500);
  assert.equal(await s.count('public.email_alerts where claimed_at is null'), 1);
});

test('rollback removes the alerts and leaves inquiries and orders working', async () => {
  const s = await setup();
  await s.db.exec(readFileSync(new URL('supabase/rollbacks/20261227140000_0006_email_alerts.sql', `file://${REPO}`), 'utf8'));
  await s.inquiry();
  await s.order();
  assert.equal(await s.count('net.requests'), 0);
  const { rows: [r] } = await s.db.query(`select to_regclass('public.email_alerts') as t`);
  assert.equal(r.t, null);
});
