import { SUPABASE_KEY, SUPABASE_URL, supabase } from './supabase';

export const SENT = 'If that email has an admin account, a reset link has been sent. Check your inbox and spam folder. If nothing arrives, wait a while before asking again.';
export const RATE_LIMITED = 'Too many requests. Please wait a few minutes and try again.';
export const NO_CONNECTION = 'Could not connect. Please try again.';
// The emailed link is single use and its tokens are already gone from the address, so a reload cannot retry.
export const LINK_UNCHECKED = 'Could not connect to check your reset link. Please ask for a new one.';
export const NO_LINK = 'To set a new password, open the reset link from your email.';
export const BAD_LINK = 'This reset link is wrong, has expired or was already used.';

// Same minimum as POST /api/auth/change-password, stricter than Supabase's 6.
export const MIN_PASSWORD = 12;

// No answer at all, or a gateway that could not reach the auth server.
const unreachable = (e) => e.name === 'AuthRetryableFetchError' && e.status !== 500;

// Only failures that happen whether or not the account exists may look different from success.
// Supabase's email send limit and sender errors happen for existing accounts only, so they read as sent.
export async function requestReset(email, origin) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${origin}/admin/reset-password` });
  if (error && unreachable(error)) return { ok: false, message: NO_CONNECTION };
  if (error?.status === 429 && error.code !== 'over_email_send_rate_limit') return { ok: false, message: RATE_LIMITED };
  return { ok: true, message: SENT };
}

// Reads the emailed link's result and removes it from the address bar and history entry.
export function takeRecoveryLink({ pathname, search, hash }, history) {
  if (!/^\/admin\/reset-password\/?$/i.test(pathname)) return null;
  if (!search && !hash) return null;
  history.replaceState(history.state, '', pathname);
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.slice(1));
  const access_token = h.get('access_token');
  const refresh_token = h.get('refresh_token');
  // The refresh token is only checked for, never kept.
  if (h.get('type') === 'recovery' && access_token && refresh_token) return { token: access_token };
  return { error: BAD_LINK };
}

// How the sign-in happened, from the access token. Supabase Auth records an emailed recovery link as `otp`
// (`recovery` in the PKCE flow). Magic link and other emailed links are `otp` too and cannot be told apart;
// this refuses password, social and SSO sessions.
const EMAILED = ['otp', 'recovery'];

// Anything but a well formed `amr` list that names an emailed link is refused.
function isEmailed(token) {
  try {
    const { amr } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const methods = amr.map((m) => m?.method ?? m);
    return methods.every((m) => typeof m === 'string') && methods.some((m) => EMAILED.includes(m));
  } catch {
    return false;
  }
}

// The recovery token is only ever sent to the site's own Auth server, with plain requests: no second Supabase
// client, so nothing stores, refreshes or listens with it, and it cannot open the dashboard.
// Status 0 means no usable answer.
async function auth(method, path, token, body) {
  try {
    const res = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/${path}`, {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json;charset=UTF-8',
        'X-Supabase-Api-Version': '2024-01-01', // errors then carry a string `code` and a `message`
      },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
    });
    if (res.status === 204) return { ok: true, status: 204 };
    const data = await res.json().catch(() => null);
    if (res.ok && !data) return { ok: false, status: 0 };
    return { ok: res.ok, status: res.status, data, code: data?.error_code ?? data?.code, message: data?.message ?? data?.msg };
  } catch {
    return { ok: false, status: 0 };
  }
}

// No answer at all, or a gateway that could not reach the auth server (the same statuses as supabase-js).
const noAnswer = ({ status }) => status === 0 || (status > 500 && status <= 504) || (status >= 520 && status <= 530);

export async function openRecovery(token) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return { error: BAD_LINK };
  const res = await auth('GET', 'user', token);
  if (noAnswer(res)) return { error: LINK_UNCHECKED };
  // The `type` in the address is not proof: the server must accept the token, then the token says how it was made.
  if (!res.ok || !res.data?.id || !isEmailed(token)) return { error: BAD_LINK };
  return { token };
}

export async function setNewPassword(token, password, repeat) {
  if (password.length < MIN_PASSWORD) return { ok: false, message: `New password must be at least ${MIN_PASSWORD} characters` };
  if (password !== repeat) return { ok: false, message: 'New passwords do not match' };

  const res = await auth('PUT', 'user', token, { password });
  if (!res.ok) {
    if (noAnswer(res)) return { ok: false, message: NO_CONNECTION };
    if (res.status === 429) return { ok: false, message: RATE_LIMITED };
    if (res.status === 401 || res.status === 403 || res.code === 'session_not_found') return { ok: false, expired: true, message: BAD_LINK };
    if ((res.code === 'same_password' || res.code === 'weak_password') && res.message) return { ok: false, message: res.message };
    return { ok: false, message: 'Failed to change password' };
  }

  // Only 204 confirms it.
  const signedOut = (await auth('POST', 'logout?scope=global', token)).status === 204;
  return !signedOut
    ? { ok: true, warning: true, message: 'Password changed, but we could not confirm that other devices were signed out. Sign in and sign out again.' }
    : { ok: true, message: 'Password changed. Please sign in.' };
}
