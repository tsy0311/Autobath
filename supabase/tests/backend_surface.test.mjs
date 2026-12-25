// The legacy Express backend (backend/, Render service autobath-api) must not serve bookings to
// visitors by email or id. Static checks: its dependencies are not installed in this harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REPO } from './db.mjs';

const src = (p) => readFileSync(new URL(p, `file://${REPO}`), 'utf8');

test('backend has no bookings-by-email route and no public guard rule for it', () => {
  assert.doesNotMatch(src('backend/routes/bookings.js'), /router\.get\(\s*['"]\/customer/);
  assert.doesNotMatch(src('backend/server.js'), /customer\\\/\[\^\/\]\+/);
});

test('public backend booking reads return no customer details', () => {
  const b = src('backend/routes/bookings.js');
  const server = src('backend/server.js');
  const rules = server.slice(server.indexOf("app.use('/api/bookings', guard(["), server.indexOf(']), bookingRoutes)'));
  // the only public GETs left are availability and the quick-link decoder (no database read)
  assert.deepEqual([...rules.matchAll(/\['GET', \/(.*?)\/\],?\s*$/gm)].map((m) => m[1]), ['^\\/availability$', '^\\/quick\\/[^/]+$']);
  const avail = b.slice(b.indexOf("router.get('/availability'"), b.indexOf("router.post('/'"));
  assert.doesNotMatch(avail, /customer_(name|email|phone)/);
});
