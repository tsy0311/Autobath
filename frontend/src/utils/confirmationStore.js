// Keeps the last confirmation across a page refresh, for this tab only.
// Stores no name, email, phone or notes: just what the confirmation view shows.
const KEY = 'autobath.lastBooking';
const FIELDS = ['ok', 'reference', 'status', 'kind', 'message', 'createdAt', 'expiresAt', 'service', 'date', 'timeSlot'];

export function saveConfirmation(record, storage = globalThis.sessionStorage) {
  try {
    const safe = Object.fromEntries(FIELDS.filter((f) => record[f] !== undefined).map((f) => [f, record[f]]));
    storage.setItem(KEY, JSON.stringify(safe));
  } catch {
    /* storage blocked: the view still works for this page load */
  }
}

export function loadConfirmation(storage = globalThis.sessionStorage) {
  try {
    const rec = JSON.parse(storage.getItem(KEY) || 'null');
    // A saved failure is not durable: the form is gone, so only held/confirmed/expired come back.
    return rec && rec.ok ? rec : null;
  } catch {
    return null;
  }
}

export function clearConfirmation(storage = globalThis.sessionStorage) {
  try {
    storage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
