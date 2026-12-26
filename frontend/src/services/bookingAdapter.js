// Booking adapters. The UI talks only to this interface:
//   loadCatalog() -> { services, packages }
//   getAvailability({ date, duration, requiresDaytime }) -> availability payload
//   submitBooking(payload, idempotencyKey) -> mock: { reference, status, createdAt, expiresAt }; live: {}
// Mock mode (vite --mode mock) uses synthetic in-memory data and sends nothing anywhere.
// A real reference, a server-side idempotency key and the cancel/reschedule capability token
// are A1/A2 backend work: the live adapter cannot invent them, so it only acknowledges the request.
import api from './api';

export const BOOKING_STATUS = { HELD: 'held', CONFIRMED: 'confirmed', EXPIRED: 'expired', FAILED: 'failed' };
export const HOLD_HOURS = 24;
const HOUR_MS = 3600 * 1000;

export const isMockMode = () => import.meta.env.MODE === 'mock';

// Mirrors the 0005 trigger: hold lasts 24h or until the appointment starts, whichever is first.
export function holdExpiry(createdAtMs, date, slot) {
  const start = Date.parse(`${date}T${slot}:00+08:00`);
  const cap = createdAtMs + HOLD_HOURS * HOUR_MS;
  return new Date(Number.isNaN(start) ? cap : Math.min(cap, start)).toISOString();
}

// A held record whose expiry has passed, or cannot be read, is never claimed as held.
export function resolveStatus(record, nowMs = Date.now()) {
  if (record.status === BOOKING_STATUS.HELD && !(Date.parse(record.expiresAt) > nowMs)) {
    return BOOKING_STATUS.EXPIRED;
  }
  return record.status;
}

// Add-on cards carry placeholder ids like "addon-3"; bookings.service_id is a bigint, so send only real ids.
export const dbServiceId = (id) => (Number.isInteger(id) ? id : undefined);

export const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// ---------- idempotent client submit ----------
// One key and one promise per distinct payload, so overlapping payloads cannot see each other's
// result. Double clicks share the in-flight call; a retry after a failure reuses the key so an
// adapter that honours it cannot create a second booking. Use a new submitter for a new booking.
export function createBookingSubmitter(adapter, makeKey = newIdempotencyKey) {
  const attempts = new Map(); // payload fingerprint -> { key, promise }
  let key = null;
  return {
    async submit(payload) {
      const fingerprint = JSON.stringify(payload);
      const attempt = attempts.get(fingerprint) ?? { key: makeKey(), promise: null };
      attempts.set(fingerprint, attempt);
      key = attempt.key;
      attempt.promise ??= Promise.resolve()
        .then(() => adapter.submitBooking(payload, attempt.key))
        .then(
          (r) => ({ ok: true, ...r }),
          (err) => {
            attempt.promise = null;
            return { ok: false, status: BOOKING_STATUS.FAILED, ...classifyError(err) };
          },
        );
      return attempt.promise;
    },
    get key() {
      return key;
    },
  };
}

// supabase-js reports a dropped connection as "<ErrorName>: <browser text>", which api.js turns into a 400.
const TRANSPORT_FAILURE =
  /^(AbortError:|(\w*Error: )?(Failed to fetch|fetch failed|Load failed|NetworkError when attempting to fetch|The network connection was lost|The Internet connection appears to be offline))/i;

// network: outcome unknown, retry is allowed; conflict: slot taken, pick another; rejected: server said no.
export function classifyError(err) {
  const status = err?.response?.status;
  if (err?.kind) return { kind: err.kind, message: err.message };
  const message = err?.response?.data?.message || err?.message || 'Booking was not accepted';
  if (!status || (status === 400 && TRANSPORT_FAILURE.test(message))) {
    return { kind: 'network', message: 'We did not get an answer from the server. Your request may or may not have been received.' };
  }
  return { kind: status === 409 ? 'conflict' : 'rejected', message };
}

// ---------- live adapter (existing Supabase-backed api.js) ----------
export function createLiveBookingAdapter(client = api) {
  return {
    async loadCatalog() {
      const [s, p] = await Promise.all([client.get('/api/services'), client.get('/api/service-packages')]);
      return { services: s.data.services || [], packages: p.data.packages || [] };
    },
    async getAvailability({ date, duration, requiresDaytime }) {
      const { data } = await client.get('/api/bookings/availability', { params: { date, duration, requiresDaytime } });
      return data;
    },
    // The server returns no reference, status or expiry yet and ignores the key (A1/A2).
    async submitBooking(payload) {
      await client.post('/api/bookings', payload);
      return {};
    },
  };
}

// ---------- mock adapter ----------
// Synthetic fixture. Names follow the existing UI matching rules so the wizard renders;
// the numbers are NOT owner-approved prices and the UI computes its own displayed prices.
const MOCK_PACKAGES = [
  { id: 9001, name: 'Basic Wash - Sedan', vehicle_type: 'sedan', base_price: 0, duration_minutes: 120, is_popular: 0 },
  { id: 9002, name: 'Premium Wash - Sedan', vehicle_type: 'sedan', base_price: 0, duration_minutes: 135, is_popular: 1 },
];
const MOCK_SLOTS = ['10:00', '11:30', '14:00', '16:30'];

export function createMockBookingAdapter({ now = () => Date.now(), failTimes = 0, conflictTimes = 0, latencyMs = 0 } = {}) {
  const records = new Map(); // idempotency key -> record
  const reservations = new Map(); // `${date}|${slot}` -> record
  let failuresLeft = failTimes;
  let conflictsLeft = conflictTimes;
  let counter = 0;
  const isTaken = (slotKey) => {
    const r = reservations.get(slotKey);
    return !!r && resolveStatus(r, now()) !== BOOKING_STATUS.EXPIRED;
  };
  const wait = () => (latencyMs ? new Promise((r) => setTimeout(r, latencyMs)) : Promise.resolve());
  return {
    mock: true,
    async loadCatalog() {
      await wait();
      return { services: [], packages: MOCK_PACKAGES };
    },
    async getAvailability({ date, duration }) {
      await wait();
      const slots = MOCK_SLOTS.filter((s) => !isTaken(`${date}|${s}`));
      return { success: true, date, slots, existingBookings: [], closed: false, duration, bufferTime: 15 };
    },
    async submitBooking(payload, key) {
      await wait();
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        const err = new Error('Network request failed');
        err.kind = 'network';
        throw err;
      }
      if (records.has(key)) return records.get(key); // idempotent replay
      const slotKey = `${payload.date}|${payload.timeSlot}`;
      if (conflictsLeft > 0) {
        conflictsLeft -= 1;
        reservations.set(slotKey, { status: BOOKING_STATUS.CONFIRMED }); // another customer got there first
      }
      if (isTaken(slotKey)) {
        const err = new Error('That slot was just taken. Please pick another time.');
        err.kind = 'conflict';
        throw err;
      }
      counter += 1;
      const t = now();
      const record = {
        reference: `MOCK-${String(counter).padStart(4, '0')}`,
        status: BOOKING_STATUS.HELD,
        createdAt: new Date(t).toISOString(),
        expiresAt: holdExpiry(t, payload.date, payload.timeSlot),
      };
      records.set(key, record);
      reservations.set(slotKey, record);
      return record;
    },
    get recordCount() {
      return records.size;
    },
  };
}

// Mock builds only: ?mockFail=N fails the first N submits, ?mockConflict=N then loses the slot N times, ?mockLatency=ms slows every call (for browser tests).
const mockFromUrl = () => {
  const q = new URLSearchParams(globalThis.location?.search || '');
  const count = (name) => Number(q.get(name)) || 0;
  return createMockBookingAdapter({ failTimes: count('mockFail'), conflictTimes: count('mockConflict'), latencyMs: count('mockLatency') });
};

let singleton;
export const getBookingAdapter = () => (singleton ??= isMockMode() ? mockFromUrl() : createLiveBookingAdapter());
