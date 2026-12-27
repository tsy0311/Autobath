// Sends one alert email for a batch of new inquiries and orders. Only the database may call it (shared secret).
// The email carries each row's type and date, the count and the admin link: no customer data.

const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = async (a, b) => {
  const [x, y] = await Promise.all([sha(a), sha(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
};
const reply = (status, message) => new Response(message, { status });
// Supabase gives functions every secret key as one JSON object, by name. No fall-back to the legacy key.
const secretKey = (json) => {
  try {
    const key = JSON.parse(json).default;
    return typeof key === 'string' ? key : '';
  } catch {
    return '';
  }
};

export async function handle(req, env, fetch = globalThis.fetch, log = console.log) {
  const secret = env.EMAIL_ALERT_SECRET;
  if (!secret || !(await same(req.headers.get('x-alert-secret') ?? '', secret))) return reply(401, 'unauthorised');
  if (req.method !== 'POST') return reply(405, 'method not allowed');

  const needed = ['EMAIL_ALERT_TO', 'ADMIN_URL', 'RESEND_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEYS'];
  const key = secretKey(env.SUPABASE_SECRET_KEYS);
  const missing = needed.filter((n) => (n === 'SUPABASE_SECRET_KEYS' ? !key : !env[n]));
  if (missing.length) {
    log(`email alert not configured: ${missing.join(', ')}`);
    return reply(500, 'not configured');
  }

  const { batch } = (await req.json().catch(() => null)) ?? {};
  if (typeof batch !== 'string' || !/^[0-9a-f-]{36}$/.test(batch)) return reply(400, 'bad request');

  const rpc = async (name) => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key, // never also as a bearer token: a secret key is not a JWT
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_batch: batch }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`database status ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };

  const date = (at) =>
    new Date(at).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });

  try {
    const rows = await rpc('get_email_alert_batch');
    if (!rows) return reply(200, 'nothing to send');

    const one = rows.length === 1;
    const list = one
      ? `Type: ${rows[0].kind}\nDate: ${date(rows[0].created_at)} (Kuala Lumpur)`
      : `${rows.length} new (dates in Kuala Lumpur time):\n${rows.map((r) => `- ${r.kind}, ${date(r.created_at)}`).join('\n')}`;
    const body = JSON.stringify({
      from: 'onboarding@resend.dev',
      to: [env.EMAIL_ALERT_TO],
      subject: one ? `AUTOBATH: new ${rows[0].kind}` : `AUTOBATH: ${rows.length} new inquiries and orders`,
      text: `${list}\nAdmin: ${env.ADMIN_URL}\n`,
    });
    // A retry after a lost response must not send a second email. The hash gives a changed email
    // (a corrected address or admin link) a new key, which Resend would otherwise refuse for 24 hours.
    const hash = Array.from(await sha(body), (v) => v.toString(16).padStart(2, '0')).join('');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `email-alert/${batch}/${hash}`,
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      log(`email alert not sent: provider status ${res.status}`);
      return reply(502, 'not sent');
    }
    await rpc('mark_email_alert_batch_sent');
    return reply(200, 'sent');
  } catch (e) {
    // The name only: error messages can carry URLs or headers.
    log(`email alert failed: ${e.name}`);
    return reply(502, 'not sent');
  }
}
