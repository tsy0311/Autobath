import { makeClient, supabase } from './supabase';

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
  if (h.get('type') === 'recovery' && access_token && refresh_token) return { tokens: { access_token, refresh_token } };
  return { error: BAD_LINK };
}

// How the sign-in happened, from the access token. Supabase Auth records an emailed recovery link as `otp`
// (`recovery` in the PKCE flow). Magic link and other emailed links are `otp` too and cannot be told apart;
// this refuses password, social and SSO sessions.
const EMAILED = ['otp', 'recovery'];

// The recovery session lives in this in-memory client only, never in the stored admin session,
// so it cannot open the dashboard.
export async function openRecovery(tokens) {
  const client = makeClient({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'autobath-recovery' });
  const { error } = await client.auth.setSession(tokens);
  if (error) return { error: unreachable(error) ? LINK_UNCHECKED : BAD_LINK };
  // The `type` in the address is not proof: decide from the session the server has just accepted.
  const { data } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!data?.currentAuthenticationMethods.some((m) => EMAILED.includes(m.method ?? m))) return { error: BAD_LINK };
  return { client };
}

export async function setNewPassword(client, password, repeat) {
  if (password.length < MIN_PASSWORD) return { ok: false, message: `New password must be at least ${MIN_PASSWORD} characters` };
  if (password !== repeat) return { ok: false, message: 'New passwords do not match' };

  const { error } = await client.auth.updateUser({ password });
  if (error) {
    if (unreachable(error)) return { ok: false, message: NO_CONNECTION };
    if (error.status === 429) return { ok: false, message: RATE_LIMITED };
    if (error.name === 'AuthSessionMissingError' || error.status === 401 || error.status === 403) return { ok: false, expired: true, message: BAD_LINK };
    if (error.code === 'same_password' || error.code === 'weak_password') return { ok: false, message: error.message };
    return { ok: false, message: 'Failed to change password' };
  }

  // client.auth.signOut() reports 401, 403 and 404 as success, so ask the server directly with this session's token.
  const { data } = await client.auth.getSession();
  const signedOut = data.session && !(await client.auth.admin.signOut(data.session.access_token, 'global')).error;
  return !signedOut
    ? { ok: true, warning: true, message: 'Password changed, but we could not confirm that other devices were signed out. Sign in and sign out again.' }
    : { ok: true, message: 'Password changed. Please sign in.' };
}
