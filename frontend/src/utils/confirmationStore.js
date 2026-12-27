// Keeps the last confirmation across a page refresh, for this tab only.
// Stores no name, email, phone or notes: just what the confirmation view shows.
import { BOOKING_STATUS } from '../services/bookingAdapter';

const KEY = 'autobath.lastBooking';
const FIELDS = ['ok', 'reference', 'status', 'createdAt', 'expiresAt', 'service', 'date', 'timeSlot'];
// A saved failure is not durable: the form is gone, so only these come back.
const RESTORABLE = [BOOKING_STATUS.HELD, BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.EXPIRED];

const isText = (v) => typeof v === 'string' && v !== '';
const isRestorable = (rec) =>
  rec?.ok === true &&
  RESTORABLE.includes(rec.status) &&
  isText(rec.reference) &&
  isText(rec.expiresAt) && !Number.isNaN(Date.parse(rec.expiresAt)) &&
  ['createdAt', 'service', 'date', 'timeSlot'].every((f) => rec[f] === undefined || isText(rec[f]));

// `storage` is resolved inside each try: with site data blocked, reading the
// sessionStorage property itself throws.
export function saveConfirmation(record, storage) {
  try {
    const safe = Object.fromEntries(FIELDS.filter((f) => record[f] !== undefined).map((f) => [f, record[f]]));
    (storage ?? globalThis.sessionStorage).setItem(KEY, JSON.stringify(safe));
  } catch {
    /* storage blocked: the view still works for this page load */
  }
}

export function loadConfirmation(storage) {
  try {
    const rec = JSON.parse((storage ?? globalThis.sessionStorage).getItem(KEY) || 'null');
    if (isRestorable(rec)) return rec;
  } catch {
    /* blocked or unreadable: treated as absent */
  }
  clearConfirmation(storage);
  return null;
}

export function clearConfirmation(storage) {
  try {
    (storage ?? globalThis.sessionStorage).removeItem(KEY);
  } catch {
    /* ignore */
  }
}
