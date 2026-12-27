// Sends the alert for one new inquiry or order. Only the database may call it (shared secret).
// The email carries the type, the date and the admin link: no customer data.

const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = async (a, b) => {
  const [x, y] = await Promise.all([sha(a), sha(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
};
const reply = (status, message) => new Response(message, { status });

export async function handle(req, env, fetch = globalThis.fetch, log = console.log) {
  const secret = env.EMAIL_ALERT_SECRET;
  if (!secret || !(await same(req.headers.get('x-alert-secret') ?? '', secret))) return reply(401, 'unauthorised');
  if (req.method !== 'POST') return reply(405, 'method not allowed');

  // Checked before claiming, so a missing secret does not use up an alert.
  const needed = ['EMAIL_ALERT_TO', 'ADMIN_URL', 'RESEND_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
  const missing = needed.filter((n) => !env[n]);
  if (missing.length) {
    log(`email alert not configured: ${missing.join(', ')}`);
    return reply(500, 'not configured');
  }

  const { kind, id } = (await req.json().catch(() => null)) ?? {};
  if (!['inquiry', 'order'].includes(kind) || typeof id !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(id))
    return reply(400, 'bad request');

  const rpc = async (name) => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_kind: kind, p_row_id: id }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`database status ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };

  try {
    const createdAt = await rpc('claim_email_alert');
    if (!createdAt) return reply(200, 'nothing to send');

    const date = new Date(createdAt).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        // A retry after a lost response must not send a second email.
        'Idempotency-Key': `email-alert/${kind}/${id}/${createdAt}`,
      },
      body: JSON.stringify({
        from: 'onboarding@resend.dev',
        to: [env.EMAIL_ALERT_TO],
        subject: `AUTOBATH: new ${kind}`,
        text: `Type: ${kind}\nDate: ${date} (Kuala Lumpur)\nAdmin: ${env.ADMIN_URL}\n`,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      log(`email alert (${kind}) not sent: provider status ${res.status}`);
      return reply(502, 'not sent');
    }
    await rpc('mark_email_alert_sent');
    return reply(200, 'sent');
  } catch (e) {
    // The name only: error messages can carry URLs or headers.
    log(`email alert (${kind}) failed: ${e.name}`);
    return reply(502, 'not sent');
  }
}
