// A privileged key must never be bundled into a browser, even by misconfiguration.
export function browserSupabaseKey(value = '') {
  const key = value.trim();
  let role;
  try {
    const payload = key.split('.');
    if (payload.length === 3) role = JSON.parse(Buffer.from(payload[1], 'base64url').toString('utf8')).role;
  } catch {
    // Preserve existing behavior for absent, demo, or malformed non-privileged values.
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') {
    throw new Error('REACT_APP_SUPABASE_KEY must be an anon or publishable key, not a privileged key');
  }
  return key;
}
