import React from 'react';
import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import BookingConfirmation from './BookingConfirmation';

const NOW = Date.parse('2027-01-10T02:00:00Z');
const held = { ok: true, reference: 'MOCK-0001', status: 'held', expiresAt: '2027-01-11T02:00:00.000Z', service: 'Mock service', date: '2027-01-12', timeSlot: '14:00' };
const html = (record, extra = {}) => renderToStaticMarkup(<BookingConfirmation record={record} now={() => NOW} {...extra} />);

test('held: shows reference, status, expiry and a polite live region', () => {
  const out = html(held);
  expect(out).toContain('MOCK-0001');
  expect(out).toContain('Status: Held');
  expect(out).toContain('Hold expires');
  expect(out).toContain('Malaysia time');
  expect(out).toContain('role="status"');
});

test('held with no server expiry says up to 24 hours instead of inventing a time', () => {
  const out = html({ ...held, reference: null, expiresAt: null });
  expect(out).toContain('Not issued yet');
  expect(out).toContain('Up to 24 hours');
});

test('a held record past expiry renders as expired with a rebook action', () => {
  const out = html({ ...held, expiresAt: '2027-01-10T01:00:00.000Z' });
  expect(out).toContain('Status: Expired');
  expect(out).toContain('Hold expired');
  expect(out).toContain('Book again');
});

test('confirmed has no expiry warning and no rebook text', () => {
  const out = html({ ...held, status: 'confirmed' });
  expect(out).toContain('Status: Confirmed');
  expect(out).not.toContain('Book again');
});

test('failed (network): alert role, retry and edit buttons, no reference', () => {
  const out = html({ ok: false, status: 'failed', kind: 'network', message: 'Could not reach the server.' });
  expect(out).toContain('role="alert"');
  expect(out).toContain('Status: Failed');
  expect(out).toContain('>Retry<');
  expect(out).toContain('Edit details');
  expect(out).not.toContain('Booking reference');
});

test('retry button is disabled while retrying', () => {
  const out = html({ ok: false, status: 'failed', kind: 'network', message: 'm' }, { retrying: true });
  expect(out).toMatch(/<button[^>]*disabled[^>]*>Retrying/);
});
