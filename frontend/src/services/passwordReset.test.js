import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ForgotPassword, ResetPassword } from '../pages/PasswordReset';
import { BAD_LINK, LINK_UNCHECKED, NO_CONNECTION, NO_LINK, RATE_LIMITED, SENT, openRecovery, requestReset, setNewPassword, takeRecoveryLink } from './passwordReset';
import { supabase } from './supabase';
import vercel from '../../vercel.json';

// Real supabase-js; only fetch is replaced.
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = { id: '00000000-0000-0000-0000-000000000001', email: 'admin@example.test' };
const session = (method) => {
  const claims = { sub: user.id, exp: 4102444800, amr: [{ method, timestamp: 1 }] };
  return { access_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2ln`, refresh_token: 'r' };
};
const tokens = session('otp');
const stub = (handler) => {
  const fetch = vi.fn(async (url, init) => handler(String(url), init));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const offline = () => { throw new TypeError('Failed to fetch'); };
const refused = (status, code) => () => reply({ code, error_code: code, msg: 'refused' }, status);

afterEach(() => vi.unstubAllGlobals());

describe('asking for a link', () => {
  const ask = () => requestReset(' admin@example.test ', 'https://site.example.test');

  test('sends the redirect on the same origin and answers neutrally', async () => {
    const fetch = stub(() => reply({}));
    expect(await ask()).toEqual({ ok: true, message: SENT });
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toContain(`/recover?redirect_to=${encodeURIComponent('https://site.example.test/admin/reset-password')}`);
    expect(JSON.parse(init.body)).toMatchObject({ email: 'admin@example.test', code_challenge: null });
  });

  // These only happen for accounts that exist, so they must look like success.
  test.each([[429, 'over_email_send_rate_limit'], [400, 'email_address_not_authorized'], [500, 'unexpected_failure']])('%s %s reads as sent', async (status, code) => {
    stub(refused(status, code));
    expect((await ask()).message).toBe(SENT);
  });

  test('rate limit', async () => {
    stub(refused(429, 'over_request_rate_limit'));
    expect(await ask()).toEqual({ ok: false, message: RATE_LIMITED });
  });

  test.each([['no answer', offline], ['gateway down', refused(503)]])('%s', async (_name, handler) => {
    stub(handler);
    expect(await ask()).toEqual({ ok: false, message: NO_CONNECTION });
  });
});

describe('the emailed link', () => {
  const path = '/admin/reset-password';
  const take = (hash, pathname = path) => {
    const history = { state: null, replaceState: vi.fn() };
    return { result: takeRecoveryLink({ pathname, search: '', hash }, history), history };
  };

  test('recovery tokens are taken and removed from the address', () => {
    const { result, history } = take('#access_token=a&refresh_token=b&type=recovery');
    expect(result).toEqual({ tokens: { access_token: 'a', refresh_token: 'b' } });
    expect(history.replaceState).toHaveBeenCalledWith(null, '', path);
  });

  test.each([
    ['expired or used', '#error=access_denied&error_code=otp_expired'],
    ['another kind of link', '#access_token=a&refresh_token=b&type=magiclink'],
    ['incomplete', '#access_token=a&type=recovery'],
  ])('%s link is refused', (_name, hash) => expect(take(hash).result).toEqual({ error: BAD_LINK }));

  test('ordinary visit and other pages', () => {
    expect(take('').result).toBeNull();
    expect(take('#access_token=a', '/').history.replaceState).not.toHaveBeenCalled();
  });

  test.each(['password', 'oauth'])('a %s session does not open the form, whatever the address says', async (method) => {
    stub(() => reply(user));
    expect(await openRecovery(session(method))).toEqual({ error: BAD_LINK });
  });

  test('a rejected session is a bad link', async () => {
    stub(refused(403, 'session_not_found'));
    expect(await openRecovery(tokens)).toEqual({ error: BAD_LINK });
  });

  test('no answer while checking the link', async () => {
    stub(offline);
    expect(await openRecovery(tokens)).toEqual({ error: LINK_UNCHECKED });
  });

  test('never becomes the stored admin session', async () => {
    stub(() => reply(user));
    expect((await openRecovery(tokens)).client).toBeDefined();
    expect((await supabase.auth.getSession()).data.session).toBeNull();
  });
});

describe('setting the password', () => {
  const good = 'a-long-new-password';
  const open = async (handler) => {
    const fetch = stub((url, init) => (init?.method === 'GET' ? reply(user) : handler(url, init)));
    const { client } = await openRecovery(tokens);
    return { client, fetch };
  };

  test.each([['short', 'short'], [good, `${good}x`]])('%s / %s is refused without a request', async (a, b) => {
    const { client, fetch } = await open(() => reply({}));
    fetch.mockClear();
    expect((await setNewPassword(client, a, b)).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('success changes it and signs out every session', async () => {
    const { client, fetch } = await open((url) => (url.includes('/logout') ? new Response(null, { status: 204 }) : reply(user)));
    expect(await setNewPassword(client, good, good)).toEqual({ ok: true, message: 'Password changed. Please sign in.' });
    expect(fetch.mock.calls.map(([u]) => String(u)).join()).toContain('/logout?scope=global');
  });

  test('failed sign-out is reported', async () => {
    const { client } = await open((url) => (url.includes('/logout') ? reply({}, 500) : reply(user)));
    expect(await setNewPassword(client, good, good)).toMatchObject({ ok: true, warning: true });
  });

  test.each([401, 403, 404])('sign-out answered %s is not reported as done', async (status) => {
    const { client } = await open((url) => (url.includes('/logout') ? reply({}, status) : reply(user)));
    expect(await setNewPassword(client, good, good)).toMatchObject({ ok: true, warning: true });
  });

  test('expired session', async () => {
    const { client } = await open(refused(403, 'session_not_found'));
    expect(await setNewPassword(client, good, good)).toEqual({ ok: false, expired: true, message: BAD_LINK });
  });
});

describe('pages', () => {
  const render = (el) => renderToStaticMarkup(<MemoryRouter><AuthProvider>{el}</AuthProvider></MemoryRouter>);

  test.each([[null, NO_LINK], [{ error: BAD_LINK }, BAD_LINK]])('no usable link: message and a way to ask again', (recovery, message) => {
    const out = render(<ResetPassword recovery={recovery} />);
    expect(out).toContain(message);
    expect(out).toContain('href="/admin/forgot-password"');
    expect(out).not.toContain('type="password"');
  });

  test('forgot password form asks for the email', () => expect(render(<ForgotPassword />)).toContain('type="email"'));

  test('admin pages are not indexed', () => {
    const rule = vercel.headers.find((h) => h.source === '/admin/(.*)');
    expect(rule.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
  });
});
