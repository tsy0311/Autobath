// The site has no email lookup for bookings: the My Bookings page, its links and its API route are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { REPO } from './db.mjs';

const src = (p) => readFileSync(new URL(p, `file://${REPO}`), 'utf8');

test('no My Bookings page, route, link or API call', () => {
  assert.equal(existsSync(new URL('frontend/src/pages/MyBookings.js', `file://${REPO}`)), false);
  for (const f of ['frontend/src/App.js', 'frontend/src/components/Header.js', 'frontend/src/components/Footer.js', 'frontend/src/services/api.js'])
    assert.doesNotMatch(src(f), /my-bookings|MyBookings|my_bookings|bookings\/customer/, f);
});
