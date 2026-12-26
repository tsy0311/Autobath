import { describe, test, expect, vi } from 'vitest';
import {
  BOOKING_STATUS, HOLD_HOURS, holdExpiry, resolveStatus, classifyError, dbServiceId,
  createBookingSubmitter, createMockBookingAdapter, createLiveBookingAdapter,
} from './bookingAdapter';

const NOW = Date.parse('2027-01-10T02:00:00Z'); // 10:00 Malaysia time
const payload = { name: 'A', email: 'a@example.test', date: '2027-01-12', timeSlot: '14:00', duration: 60 };

describe('holdExpiry', () => {
  test('is 24h after creation when the appointment is later', () => {
    expect(holdExpiry(NOW, '2027-01-12', '14:00')).toBe(new Date(NOW + HOLD_HOURS * 3600e3).toISOString());
  });
  test('is capped at the appointment start (Malaysia time)', () => {
    expect(holdExpiry(NOW, '2027-01-10', '14:00')).toBe('2027-01-10T06:00:00.000Z');
  });
});

describe('resolveStatus', () => {
  const held = { status: BOOKING_STATUS.HELD, expiresAt: new Date(NOW + 1000).toISOString() };
  test('held stays held before expiry and becomes expired at expiry', () => {
    expect(resolveStatus(held, NOW)).toBe('held');
    expect(resolveStatus(held, NOW + 1000)).toBe('expired');
  });
  test('confirmed never expires; a hold without a readable expiry is never claimed as held', () => {
    expect(resolveStatus({ status: 'confirmed', expiresAt: held.expiresAt }, NOW + 1e9)).toBe('confirmed');
    expect(resolveStatus({ status: 'held', expiresAt: null }, NOW)).toBe('expired');
    expect(resolveStatus({ status: 'held', expiresAt: 'soon' }, NOW)).toBe('expired');
  });
});

describe('classifyError', () => {
  test('no response = network (outcome unknown)', () => {
    expect(classifyError(new Error('x')).kind).toBe('network');
  });
  test('supabase dropped connection arrives as a 400 "Failed to fetch"', () => {
    const err = Object.assign(new Error('TypeError: Failed to fetch'), { response: { status: 400, data: {} } });
    expect(classifyError(err).kind).toBe('network');
  });
  test('409 = conflict, other statuses = rejected with the server message', () => {
    expect(classifyError({ response: { status: 409, data: { message: 'slot' } } }).kind).toBe('conflict');
    expect(classifyError({ response: { status: 400, data: { message: 'bad' } } })).toEqual({ kind: 'rejected', message: 'bad' });
  });
  test('an explicit status wins over network-like wording', () => {
    const withStatus = (status, message) => ({ response: { status, data: { message } } });
    expect(classifyError(withStatus(403, 'Network access denied')).kind).toBe('rejected');
    expect(classifyError(withStatus(403, 'TypeError: Failed to fetch')).kind).toBe('rejected');
    expect(classifyError(withStatus(409, 'Failed to fetch slot: network busy')).kind).toBe('conflict');
    expect(classifyError(withStatus(400, 'Unknown network in address')).kind).toBe('rejected');
  });
  test.each([
    'TypeError: Failed to fetch',
    'TypeError: NetworkError when attempting to fetch resource.',
    'TypeError: Load failed',
    'AbortError: signal is aborted without reason',
  ])('wrapped transport failure "%s" = network', (message) => {
    expect(classifyError({ response: { status: 400, data: { message } } }).kind).toBe('network');
  });
});

test('dbServiceId drops placeholder add-on ids', () => {
  expect(dbServiceId('addon-3')).toBeUndefined();
  expect(dbServiceId(undefined)).toBeUndefined();
  expect(dbServiceId(12)).toBe(12);
});

describe('mock adapter + submitter', () => {
  test('success returns reference, held status and expiry', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW });
    const out = await createBookingSubmitter(adapter).submit(payload);
    expect(out).toMatchObject({ ok: true, reference: 'MOCK-0001', status: 'held' });
    expect(out.expiresAt).toBe(new Date(NOW + 24 * 3600e3).toISOString());
  });

  test('double click makes one booking', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW, latencyMs: 5 });
    const s = createBookingSubmitter(adapter);
    const [a, b] = await Promise.all([s.submit(payload), s.submit(payload)]);
    expect(a).toBe(b);
    expect(adapter.recordCount).toBe(1);
  });

  test('submitting again after success replays, never re-books', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW });
    const s = createBookingSubmitter(adapter);
    const first = await s.submit(payload);
    expect(await s.submit(payload)).toBe(first);
    expect(adapter.recordCount).toBe(1);
  });

  test('network failure then retry reuses the key and books once', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW, failTimes: 1 });
    const s = createBookingSubmitter(adapter);
    const failed = await s.submit(payload);
    expect(failed).toMatchObject({ ok: false, status: 'failed', kind: 'network' });
    const keyAfterFail = s.key;
    const retried = await s.submit(payload);
    expect(s.key).toBe(keyAfterFail);
    expect(retried).toMatchObject({ ok: true, reference: 'MOCK-0001' });
    expect(adapter.recordCount).toBe(1);
  });

  test('an adapter that honours the key returns the same record for a repeated key', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW });
    const a = await adapter.submitBooking(payload, 'k1');
    const b = await adapter.submitBooking(payload, 'k1');
    expect(b).toBe(a);
  });

  test('changed details get a new key', async () => {
    const keys = ['k1', 'k2'];
    const s = createBookingSubmitter(createMockBookingAdapter({ now: () => NOW }), () => keys.shift());
    await s.submit(payload);
    expect(s.key).toBe('k1');
    await s.submit({ ...payload, timeSlot: '16:30' });
    expect(s.key).toBe('k2');
  });

  test('a taken slot is a conflict, not a crash', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW });
    await createBookingSubmitter(adapter).submit(payload);
    const out = await createBookingSubmitter(adapter).submit(payload);
    expect(out).toMatchObject({ ok: false, kind: 'conflict' });
    expect((await adapter.getAvailability({ date: payload.date, duration: 60 })).slots).not.toContain('14:00');
  });
});

describe('overlapping submits with different payloads', () => {
  const other = { ...payload, timeSlot: '16:30' };
  const deferredAdapter = () => {
    const calls = [];
    return {
      calls,
      submitBooking: (p, key) => new Promise((resolve, reject) => calls.push({ key, reject, ok: () => resolve({ reference: p.timeSlot }) })),
    };
  };

  test.each([['A first', [0, 1]], ['B first', [1, 0]]])('%s: each payload gets its own result and one request', async (_, order) => {
    const adapter = deferredAdapter();
    const s = createBookingSubmitter(adapter);
    const a = s.submit(payload);
    const b = s.submit(other);
    await Promise.resolve();
    adapter.calls[order[0]].ok();
    await [a, b][order[0]];
    const againA = s.submit(payload);
    const againB = s.submit(other);
    await Promise.resolve();
    expect(adapter.calls).toHaveLength(2);
    adapter.calls[order[1]].ok();
    expect((await a).reference).toBe('14:00');
    expect((await againA).reference).toBe('14:00');
    expect((await b).reference).toBe('16:30');
    expect((await againB).reference).toBe('16:30');
    expect(adapter.calls[0].key).not.toBe(adapter.calls[1].key);
  });

  test('going back to an earlier payload after its failure reuses its key', async () => {
    const adapter = deferredAdapter();
    const s = createBookingSubmitter(adapter);
    const a = s.submit(payload);
    await Promise.resolve();
    adapter.calls[0].reject(new Error('dropped'));
    await a;
    s.submit(other);
    s.submit(payload);
    await Promise.resolve();
    expect(adapter.calls[2].key).toBe(adapter.calls[0].key);
  });
});

test('an adapter that throws synchronously becomes a failed outcome and can be retried', async () => {
  const submitBooking = vi.fn().mockImplementationOnce(() => { throw new Error('boom'); }).mockResolvedValueOnce({ reference: 'R' });
  const s = createBookingSubmitter({ submitBooking });
  expect(await s.submit(payload)).toMatchObject({ ok: false, status: 'failed' });
  expect(await s.submit(payload)).toMatchObject({ ok: true, reference: 'R' });
});

describe('mock slot release', () => {
  test('an expired hold frees its slot for availability and for a new booking', async () => {
    let t = NOW;
    const adapter = createMockBookingAdapter({ now: () => t });
    await adapter.submitBooking(payload, 'k1');
    const slots = async () => (await adapter.getAvailability({ date: payload.date, duration: 60 })).slots;
    expect(await slots()).not.toContain('14:00');
    t += 25 * 3600e3;
    expect(await slots()).toContain('14:00');
    expect(await adapter.submitBooking(payload, 'k2')).toMatchObject({ reference: 'MOCK-0002', status: 'held' });
    expect(await slots()).not.toContain('14:00');
  });

  test('conflictTimes simulates another customer taking the slot first', async () => {
    const adapter = createMockBookingAdapter({ now: () => NOW, failTimes: 1, conflictTimes: 1 });
    const s = createBookingSubmitter(adapter);
    expect((await s.submit(payload)).kind).toBe('network');
    expect((await s.submit(payload)).kind).toBe('conflict');
    expect((await adapter.getAvailability({ date: payload.date, duration: 60 })).slots).not.toContain('14:00');
  });
});

describe('live adapter', () => {
  test('acknowledges only: claims no hold, reference or expiry; maps a network error', async () => {
    const post = vi.fn().mockResolvedValueOnce({ data: { success: true } });
    const live = createLiveBookingAdapter({ get: vi.fn(), post }, () => NOW);
    const out = await createBookingSubmitter(live).submit(payload);
    expect(post).toHaveBeenCalledWith('/api/bookings', payload);
    expect(out).toEqual({ ok: true });

    const down = createLiveBookingAdapter({ get: vi.fn(), post: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) });
    expect(await createBookingSubmitter(down).submit(payload)).toMatchObject({ ok: false, kind: 'network' });
  });
});
