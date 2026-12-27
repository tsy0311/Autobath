// Pure owner-dashboard calculations. No fetching, no clock: callers pass `now`.
// Booking rows follow public.bookings; ledger rows are { id, kind, amount, status, paymentVerified }.
export const EXPIRING_SOON_HOURS = 6; // owner-tunable; not an approved business rule
const MIN = 60 * 1000;

const KL_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' });
export const shopDate = (nowMs) => KL_DATE.format(new Date(nowMs));

const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const endTime = (slot, duration) => {
  const total = toMin(slot) + (duration || 60);
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

// pending + past expiry is "expired" even if the database has not cancelled it yet.
export function effectiveStatus(b, nowMs) {
  if (b.status === 'pending' && b.expires_at && Date.parse(b.expires_at) <= nowMs) return 'expired';
  return b.status;
}

const byStart = (a, b) => (a.date + a.time_slot).localeCompare(b.date + b.time_slot);

// Single bay: today's non-cancelled, non-expired bookings in start order.
export function todaySchedule(bookings, nowMs) {
  const today = shopDate(nowMs);
  return bookings
    .filter((b) => b.date === today && ['pending', 'confirmed', 'completed'].includes(effectiveStatus(b, nowMs)))
    .sort(byStart)
    .map((b) => ({ ...b, end_time: endTime(b.time_slot, b.duration_minutes), state: effectiveStatus(b, nowMs) }));
}

// Pending holds that are still live. expires_at null = grandfathered (no expiry recorded).
export function activeHolds(bookings, nowMs) {
  return bookings
    .filter((b) => effectiveStatus(b, nowMs) === 'pending')
    .map((b) => {
      const msLeft = b.expires_at ? Date.parse(b.expires_at) - nowMs : null;
      return { ...b, minutesLeft: msLeft === null ? null : Math.floor(msLeft / MIN), expiringSoon: msLeft !== null && msLeft <= EXPIRING_SOON_HOURS * 60 * MIN };
    })
    .sort((a, b) => (a.minutesLeft ?? Infinity) - (b.minutesLeft ?? Infinity));
}

// Owner action list. confirm: live holds that need a yes. rebook: holds that lapsed before anyone confirmed.
// shortcut: a hold already auto-cancelled in the database looks like any cancelled row, so it is not listed; needs a cancel reason from A1.
export function actionQueue(bookings, nowMs) {
  return {
    confirm: activeHolds(bookings, nowMs),
    rebook: bookings.filter((b) => effectiveStatus(b, nowMs) === 'expired').sort(byStart),
  };
}

const cents = (n) => Math.round(Number(n) * 100);
const empty = () => ({ paidConfirmed: 0, unpaid: 0, cancelled: 0 });

// Cancelled never counts as revenue. Otherwise paid only when payment was verified.
// Amounts are summed in cents. Refunds are not modelled: the schema has no refund record.
export function revenueBreakdown(ledger) {
  const out = { service: empty(), retail: empty() };
  for (const e of ledger) {
    const bucket = out[e.kind === 'retail' ? 'retail' : 'service'];
    const key = e.status === 'cancelled' ? 'cancelled' : e.paymentVerified ? 'paidConfirmed' : 'unpaid';
    bucket[key] += cents(e.amount);
  }
  const fmt = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / 100]));
  return { service: fmt(out.service), retail: fmt(out.retail) };
}
