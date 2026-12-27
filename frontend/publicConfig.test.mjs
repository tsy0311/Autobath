import { test, expect } from 'vitest';
import { browserSupabaseKey } from './publicConfig.mjs';

const mockJwt = role => 'test.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.test';
test('rejects modern secret and legacy service role keys without echoing them', () => {
  for (const key of ['sb_secret_synthetic-do-not-use', mockJwt('service_role')]) {
    expect(() => browserSupabaseKey(key)).toThrow(/must be an anon or publishable key/);
    try { browserSupabaseKey(key); } catch (err) { expect(err.message).not.toContain(key); }
  }
});
test('keeps existing publishable, anon, blank and demo configuration', () => {
  for (const key of ['sb_publishable_test', mockJwt('anon'), '', 'dummy']) {
    expect(browserSupabaseKey(key)).toBe(key);
  }
});
