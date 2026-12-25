// Booking adapters. The UI talks only to this interface:
//   loadCatalog() -> { services, packages }
//   getAvailability({ date, duration, requiresDaytime }) -> availability payload
//   submitBooking(payload, idempotencyKey) -> { reference, status, createdAt, expiresAt }
// Mock mode (vite --mode mock) uses synthetic in-memory data and sends nothing anywhere.
// A real reference, a server-side idempotency key and the cancel/reschedule capability token
// are A1/A2 backend work: the live adapter cannot invent them, so it reports reference: null.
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

// A held record whose expiry has passed is shown as expired, even if nobody refreshed it.
export function resolveStatus(record, nowMs = Date.now()) {
  if (record.status === BOOKING_STATUS.HELD && record.expiresAt && Date.parse(record.expiresAt) <= nowMs) {
    return BOOKING_STATUS.EXPIRED;
  }
  return record.status;
}

// Add-on cards carry placeholder ids like "addon-3"; bookings.service_id is a bigint, so send only real ids.
export const dbServiceId = (id) => (Number.isInteger(id) ? id : undefined);

export const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// ---------- idempotent client submit ----------
// One key per distinct payload. Double clicks share the in-flight call; a retry after a
// failure reuses the key so an adapter that honours it cannot create a second booking.
export function createBookingSubmitter(adapter, makeKey = newIdempotencyKey) {
  let key = null;
  let fingerprint = null;
  let inflight = null;
  let done = null;
  return {
    async submit(payload) {
      const fp = JSON.stringify(payload);
      if (fp !== fingerprint) {
        fingerprint = fp;
        key = makeKey();
        inflight = null;
        done = null;
      }
      if (done) return done;
      if (inflight) return inflight;
      inflight = adapter
        .submitBooking(payload, key)
        .then((r) => (done = { ok: true, ...r }))
        .catch((err) => ({ ok: false, status: BOOKING_STATUS.FAILED, ...classifyError(err) }))
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
    get key() {
      return key;
    },
  };
}

// network: outcome unknown, retry is allowed; conflict: slot taken, pick another; rejected: server said no.
export function classifyError(err) {
  const status = err?.response?.status;
  if (err?.kind) return { kind: err.kind, message: err.message };
  const message = err?.response?.data?.message || err?.message || 'Booking was not accepted';
  // supabase-js reports a dropped connection as a plain error, which api.js turns into a 400.
  if (!status || /failed to fetch|network|load failed/i.test(message)) {
    return { kind: 'network', message: 'Could not reach the server. Your request may or may not have been received.' };
  }
  return { kind: status === 409 ? 'conflict' : 'rejected', message };
}

// ---------- live adapter (existing Supabase-backed api.js) ----------
export function createLiveBookingAdapter(client = api, now = () => Date.now()) {
  return {
    async loadCatalog() {
      const [s, p] = await Promise.all([client.get('/api/services'), client.get('/api/service-packages')]);
      return { services: s.data.services || [], packages: p.data.packages || [] };
    },
    async getAvailability({ date, duration, requiresDaytime }) {
      const { data } = await client.get('/api/bookings/availability', { params: { date, duration, requiresDaytime } });
      return data;
    },
    // The server does not return a reference or expiry yet and ignores the key (A1/A2).
    async submitBooking(payload) {
      await client.post('/api/bookings', payload);
      return { reference: null, status: BOOKING_STATUS.HELD, createdAt: new Date(now()).toISOString(), expiresAt: null };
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

export function createMockBookingAdapter({ now = () => Date.now(), failTimes = 0, latencyMs = 0 } = {}) {
  const records = new Map(); // idempotency key -> record
  const taken = new Set(); // `${date}|${slot}`
  let failuresLeft = failTimes;
  let counter = 0;
  const wait = () => (latencyMs ? new Promise((r) => setTimeout(r, latencyMs)) : Promise.resolve());
  return {
    mock: true,
    async loadCatalog() {
      await wait();
      return { services: [], packages: MOCK_PACKAGES };
    },
    async getAvailability({ date, duration }) {
      await wait();
      const slots = MOCK_SLOTS.filter((s) => !taken.has(`${date}|${s}`));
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
      if (taken.has(slotKey)) {
        const err = new Error('That slot was just taken. Please pick another time.');
        err.kind = 'conflict';
        throw err;
      }
      taken.add(slotKey);
      counter += 1;
      const t = now();
      const record = {
        reference: `MOCK-${String(counter).padStart(4, '0')}`,
        status: BOOKING_STATUS.HELD,
        createdAt: new Date(t).toISOString(),
        expiresAt: holdExpiry(t, payload.date, payload.timeSlot),
      };
      records.set(key, record);
      return record;
    },
    get recordCount() {
      return records.size;
    },
  };
}

// Mock builds only: ?mockFail=N fails the first N submits, ?mockLatency=ms slows every call (for browser tests).
const mockFromUrl = () => {
  const q = new URLSearchParams(globalThis.location?.search || '');
  return createMockBookingAdapter({ failTimes: Number(q.get('mockFail')) || 0, latencyMs: Number(q.get('mockLatency')) || 0 });
};

let singleton;
export const getBookingAdapter = () => (singleton ??= isMockMode() ? mockFromUrl() : createLiveBookingAdapter());
