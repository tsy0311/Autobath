import React from 'react';
import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import OwnerDashboard, { REVENUE_LABEL } from './OwnerDashboard';
import { buildMockDashboardData } from '../mocks/dashboardFixture';

const NOW = Date.parse('2027-01-10T04:00:00Z');
const { bookings, ledger } = buildMockDashboardData(NOW);
const out = renderToStaticMarkup(<OwnerDashboard bookings={bookings} ledger={ledger} now={NOW} />);

test('labels the data as mock and the revenue as unverified', () => {
  expect(REVENUE_LABEL).toBe('mock: payment status not verified');
  expect(out).toContain('mock: payment status not verified');
  expect(out).toContain('Mock data: not connected');
});

test('has all four panels as labelled sections', () => {
  for (const id of ['od-schedule', 'od-holds', 'od-queue', 'od-revenue']) expect(out).toContain(`aria-labelledby="${id}"`);
  expect(out).toContain("Today&#x27;s bay schedule (2027-01-10)");
});

test('tables have captions and column/row headers for screen readers', () => {
  expect(out).toContain('<caption class="sr-only">');
  expect(out).toContain('scope="col"');
  expect(out).toContain('scope="row"');
});

test('revenue shows paid, unpaid and cancelled columns', () => {
  expect(out).toContain('Paid / confirmed');
  expect(out).toContain('Unpaid');
  expect(out).toContain('Cancelled (not revenue)');
});

test('queue lists the lapsed hold under rebook and shows legacy hold flag', () => {
  expect(out).toContain('To rebook, hold lapsed (1)');
  expect(out).toContain('Mock Customer 6');
  expect(out).toContain('Legacy hold');
  expect(out).toContain('Expiring soon');
});

test('empty data renders empty-state text, not blank tables', () => {
  const empty = renderToStaticMarkup(<OwnerDashboard bookings={[]} ledger={[]} now={NOW} />);
  expect(empty).toContain('No bookings today.');
  expect(empty).toContain('No live holds.');
});
