// Synthetic owner-dashboard data, built relative to `nowMs` so "today" always has rows.
// Amounts and names are made up for the mock; they are not prices or customers.
const H = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const KL = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOffset = (nowMs, d) => KL.format(new Date(nowMs + d * 24 * H));

export function buildMockDashboardData(nowMs) {
  const today = dayOffset(nowMs, 0);
  const tomorrow = dayOffset(nowMs, 1);
  const row = (id, o) => ({ customer_name: `Mock Customer ${id}`, service_name: 'Mock service', duration_minutes: 60, status: 'pending', expires_at: null, ...o, id });
  const bookings = [
    row(1, { date: today, time_slot: '10:00', status: 'completed', duration_minutes: 90 }),
    row(2, { date: today, time_slot: '14:00', status: 'confirmed', duration_minutes: 120 }),
    row(3, { date: today, time_slot: '17:00', status: 'pending', expires_at: iso(nowMs + 2 * H) }),
    row(4, { date: tomorrow, time_slot: '11:00', status: 'pending', expires_at: iso(nowMs + 20 * H) }),
    row(5, { date: tomorrow, time_slot: '15:00', status: 'pending', expires_at: null }),
    row(6, { date: tomorrow, time_slot: '10:00', status: 'pending', expires_at: iso(nowMs - 3 * H) }),
    row(7, { date: today, time_slot: '19:00', status: 'cancelled' }),
  ];
  const ledger = [
    { id: 'S1', kind: 'service', amount: 100, status: 'completed', paymentVerified: true },
    { id: 'S2', kind: 'service', amount: 200, status: 'confirmed', paymentVerified: false },
    { id: 'S3', kind: 'service', amount: 150, status: 'cancelled', paymentVerified: false },
    { id: 'R1', kind: 'retail', amount: 50, status: 'processing', paymentVerified: true },
    { id: 'R2', kind: 'retail', amount: 30, status: 'pending', paymentVerified: false },
    { id: 'R3', kind: 'retail', amount: 20, status: 'cancelled', paymentVerified: true },
  ];
  return { bookings, ledger };
}
