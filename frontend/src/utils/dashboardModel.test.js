import { test, expect } from 'vitest';
import { todaySchedule, activeHolds, actionQueue, revenueBreakdown, effectiveStatus, endTime } from './dashboardModel';
import { buildMockDashboardData } from '../mocks/dashboardFixture';

const NOW = Date.parse('2027-01-10T04:00:00Z'); // 12:00 Malaysia, 2027-01-10
const { bookings, ledger } = buildMockDashboardData(NOW);

test('effectiveStatus: pending past expiry is expired; others unchanged', () => {
  expect(effectiveStatus({ status: 'pending', expires_at: '2027-01-10T03:00:00Z' }, NOW)).toBe('expired');
  expect(effectiveStatus({ status: 'pending', expires_at: null }, NOW)).toBe('pending');
  expect(effectiveStatus({ status: 'confirmed', expires_at: '2020-01-01T00:00:00Z' }, NOW)).toBe('confirmed');
});

test('endTime adds duration and wraps past midnight', () => {
  expect(endTime('10:00', 90)).toBe('11:30');
  expect(endTime('23:30', 60)).toBe('00:30');
});

test("today's schedule: this shop-day only, no cancelled, start order", () => {
  const s = todaySchedule(bookings, NOW);
  expect(s.map((b) => b.id)).toEqual([1, 2, 3]);
  expect(s[0]).toMatchObject({ end_time: '11:30', state: 'completed' });
});

test('schedule uses Malaysia date: 17:00Z on the 9th is already the 10th at 01:00', () => {
  const late = Date.parse('2027-01-09T17:00:00Z');
  const rows = [{ id: 1, date: '2027-01-10', time_slot: '10:00', status: 'confirmed', duration_minutes: 60 }];
  expect(todaySchedule(rows, late)).toHaveLength(1);
});

test('active holds: soonest expiry first, legacy (no expiry) last and flagged by null minutes', () => {
  const holds = activeHolds(bookings, NOW);
  expect(holds.map((b) => b.id)).toEqual([3, 4, 5]);
  expect(holds[0]).toMatchObject({ minutesLeft: 120, expiringSoon: true });
  expect(holds[1].expiringSoon).toBe(false);
  expect(holds[2].minutesLeft).toBeNull();
});

test('queue: lapsed hold goes to rebook, live holds to confirm, cancelled in neither', () => {
  const q = actionQueue(bookings, NOW);
  expect(q.confirm.map((b) => b.id)).toEqual([3, 4, 5]);
  expect(q.rebook.map((b) => b.id)).toEqual([6]);
});

test('revenue: cancelled is never revenue, unverified is unpaid, retail kept separate', () => {
  expect(revenueBreakdown(ledger)).toEqual({
    service: { paidConfirmed: 100, unpaid: 200, cancelled: 150 },
    retail: { paidConfirmed: 50, unpaid: 30, cancelled: 20 },
  });
});

test('revenue sums in cents (no float drift)', () => {
  const rows = [0.1, 0.2].map((amount, i) => ({ id: i, kind: 'service', amount, status: 'confirmed', paymentVerified: true }));
  expect(revenueBreakdown(rows).service.paidConfirmed).toBe(0.3);
});
