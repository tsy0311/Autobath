import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBookingSubmitter, createLiveBookingAdapter } from './bookingAdapter';

// Real api.js and supabase-js; only fetch is replaced, so the HTTP status crosses every layer.
const payload = { name: 'A', email: 'a@example.test', date: '2027-01-13', timeSlot: '14:00', duration: 60 };
const reply = (status, body) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const submitWith = (fetchStub) => {
  vi.stubGlobal('fetch', fetchStub);
  return createBookingSubmitter(createLiveBookingAdapter()).submit(payload);
};

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-10T04:00:00Z') }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('booking insert: only a structured database refusal is a definite rejection', () => {
  test.each([
    ['504 JSON', reply(504, { message: 'Upstream response timed out' })],
    ['502 HTML', reply(502, '<html>Bad gateway</html>')],
    ['503 empty', reply(503, '')],
    ['500 with a database code', reply(500, { code: '57014', message: 'canceling statement due to statement timeout' })],
    ['408', reply(408, { message: 'Request timeout' })],
    ['408 with a gateway code', reply(408, { code: 408, message: 'Request timeout' })],
    ['400 without a database code', reply(400, { message: 'Bad request' })],
    ['200 with an unreadable body', reply(200, '<html>portal</html>')],
    ['dropped connection', async () => { throw new TypeError('Failed to fetch'); }],
    ['unlisted transport message', async () => { throw new TypeError('socket hang up'); }],
  ])('%s = outcome unknown', async (_name, fetchStub) => {
    expect(await submitWith(fetchStub)).toMatchObject({ ok: false, kind: 'network' });
  });

  test.each([
    ['slot taken', 400, 'P0001', 'Time slot not available', 'conflict'],
    ['closed day', 400, 'P0001', 'Closed on Tuesdays', 'rejected'],
    ['row level security', 401, '42501', 'new row violates row-level security policy', 'rejected'],
    ['bad value', 400, '22P02', 'invalid input syntax', 'rejected'],
    ['schema cache', 400, 'PGRST204', 'Could not find the column', 'rejected'],
  ])('%s stays a definite answer', async (_name, status, code, message, kind) => {
    expect(await submitWith(reply(status, { code, message }))).toMatchObject({ ok: false, kind, message });
  });

  test('201 is acknowledged', async () => {
    expect(await submitWith(reply(201, ''))).toEqual({ ok: true });
  });
});
