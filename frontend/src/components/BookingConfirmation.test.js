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
  expect(out).not.toContain('Hold expire');
});

test('unknown outcome (network): never says "not sent", offers only the safe retry', () => {
  const out = html({ ok: false, status: 'failed', kind: 'network', message: 'No answer from the server.' });
  expect(out).toContain('role="alert"');
  expect(out).toContain('We could not confirm your booking');
  expect(out).toContain('Status: Unknown');
  expect(out).not.toContain('not sent');
  expect(out).toContain('>Retry<');
  expect(out).not.toContain('Edit details');
  expect(out).not.toContain('Booking reference');
});

test('definite rejection: says not accepted and offers edit, not an identical retry', () => {
  const out = html({ ok: false, status: 'failed', kind: 'rejected', message: 'Closed on Tuesdays' });
  expect(out).toContain('Your booking was not accepted');
  expect(out).toContain('Closed on Tuesdays');
  expect(out).toContain('Edit details');
  expect(out).not.toContain('>Retry<');
});

test('retry button is disabled while retrying', () => {
  const out = html({ ok: false, status: 'failed', kind: 'network', message: 'm' }, { retrying: true });
  expect(out).toMatch(/<button[^>]*disabled[^>]*>Retrying/);
});
