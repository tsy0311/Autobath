import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ForgotPassword, ResetPassword } from '../pages/PasswordReset';
import { BAD_LINK, LINK_UNCHECKED, NO_CONNECTION, NO_LINK, RATE_LIMITED, SENT, openRecovery, requestReset, setNewPassword, takeRecoveryLink } from './passwordReset';
import { SUPABASE_KEY, SUPABASE_URL, supabase } from './supabase';
import vercel from '../../vercel.json';

// Real code and supabase-js; only fetch is replaced.
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = { id: '00000000-0000-0000-0000-000000000001', email: 'admin@example.test' };
const jwt = (claims) => `e30.${Buffer.from(JSON.stringify({ sub: user.id, exp: 4102444800, ...claims })).toString('base64url')}.c2ln`;
const session = (method) => jwt({ amr: [{ method, timestamp: 1 }] });
const token = session('otp');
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
    expect(result).toEqual({ token: 'a' });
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

  test.each([
    ['missing', {}],
    ['a string', { amr: 'otp' }],
    ['a null entry', { amr: [null] }],
    ['a null entry beside a good one', { amr: [null, { method: 'otp' }] }],
  ])('amr %s is a bad link', async (_name, claims) => {
    stub(() => reply(user));
    expect(await openRecovery(jwt(claims))).toEqual({ error: BAD_LINK });
  });

  test('a token that is not a JWT is never sent', async () => {
    const fetch = stub(() => reply(user));
    expect(await openRecovery('a\nb')).toEqual({ error: BAD_LINK });
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([403, 429, 500])('a %s answer is a bad link', async (status) => {
    stub(refused(status, 'refused'));
    expect(await openRecovery(token)).toEqual({ error: BAD_LINK });
  });

  test.each([['no answer', offline], ['gateway down', refused(503)]])('%s while checking the link', async (_name, handler) => {
    stub(handler);
    expect(await openRecovery(token)).toEqual({ error: LINK_UNCHECKED });
  });

  test('the token goes only to the Auth server, in a header', async () => {
    const fetch = stub(() => reply(user));
    expect(await openRecovery(token)).toEqual({ token });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${SUPABASE_URL}/auth/v1/user`);
    expect(init.headers).toMatchObject({ apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` });
    expect(init.redirect).toBe('error');
    expect((await supabase.auth.getSession()).data.session).toBeNull();
  });
});

describe('setting the password', () => {
  const good = 'a-long-new-password';
  const open = async (handler) => {
    const fetch = stub((url, init) => (init?.method === 'GET' ? reply(user) : handler(url, init)));
    await openRecovery(token);
    return { fetch };
  };

  test.each([['short', 'short'], [good, `${good}x`]])('%s / %s is refused without a request', async (a, b) => {
    const { fetch } = await open(() => reply({}));
    fetch.mockClear();
    expect((await setNewPassword(token, a, b)).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('success changes it and signs out every session', async () => {
    const { fetch } = await open((url) => (url.includes('/logout') ? new Response(null, { status: 204 }) : reply(user)));
    expect(await setNewPassword(token, good, good)).toEqual({ ok: true, message: 'Password changed. Please sign in.' });
    expect(fetch.mock.calls.map(([u]) => String(u)).join()).toContain('/logout?scope=global');
  });

  test('failed sign-out is reported', async () => {
    await open((url) => (url.includes('/logout') ? reply({}, 500) : reply(user)));
    expect(await setNewPassword(token, good, good)).toMatchObject({ ok: true, warning: true });
  });

  test.each([401, 403, 404])('sign-out answered %s is not reported as done', async (status) => {
    await open((url) => (url.includes('/logout') ? reply({}, status) : reply(user)));
    expect(await setNewPassword(token, good, good)).toMatchObject({ ok: true, warning: true });
  });

  test.each([
    [429, 'over_request_rate_limit', RATE_LIMITED],
    [500, 'unexpected_failure', 'Failed to change password'],
    [503, 'x', NO_CONNECTION],
    [422, 'same_password', 'refused'],
    [422, 'weak_password', 'refused'],
  ])('a %s %s answer keeps its message', async (status, code, message) => {
    await open(() => reply({ code, message: 'refused' }, status));
    expect(await setNewPassword(token, good, good)).toEqual({ ok: false, message });
  });

  test('expired session', async () => {
    await open(refused(403, 'session_not_found'));
    expect(await setNewPassword(token, good, good)).toEqual({ ok: false, expired: true, message: BAD_LINK });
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
