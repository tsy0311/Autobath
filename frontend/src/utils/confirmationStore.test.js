import { test, expect, afterEach } from 'vitest';
import { saveConfirmation, loadConfirmation, clearConfirmation } from './confirmationStore';

const held = { ok: true, reference: 'R1', status: 'held', expiresAt: '2027-01-11T02:00:00.000Z' };

const memory = () => {
  const m = new Map();
  return { setItem: (k, v) => m.set(k, v), getItem: (k) => m.get(k) ?? null, removeItem: (k) => m.delete(k), raw: () => [...m.values()].join('') };
};

test('stores the confirmation without personal details', () => {
  const st = memory();
  saveConfirmation({ ...held, date: '2027-01-12', timeSlot: '14:00', name: 'Ann', email: 'ann@example.test', phone: '012', notes: 'x' }, st);
  expect(st.raw()).not.toMatch(/Ann|ann@example|012|"notes"/);
  expect(loadConfirmation(st)).toMatchObject({ reference: 'R1', status: 'held' });
});

test('a failed attempt is not restored after refresh; clear removes the record', () => {
  const st = memory();
  saveConfirmation({ ok: false, status: 'failed', kind: 'network', message: 'm' }, st);
  expect(loadConfirmation(st)).toBeNull();
  saveConfirmation(held, st);
  expect(loadConfirmation(st)).toEqual(held);
  clearConfirmation(st);
  expect(loadConfirmation(st)).toBeNull();
});

test('blocked storage never throws', () => {
  const blocked = { setItem() { throw new Error('denied'); }, getItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  expect(() => saveConfirmation({ ok: true }, blocked)).not.toThrow();
  expect(loadConfirmation(blocked)).toBeNull();
  expect(() => clearConfirmation(blocked)).not.toThrow();
});

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
  else delete globalThis.sessionStorage;
});

test('a browser that throws on the sessionStorage property itself never breaks the page', () => {
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  expect(() => saveConfirmation(held)).not.toThrow();
  expect(loadConfirmation()).toBeNull();
  expect(() => clearConfirmation()).not.toThrow();
});

test.each([
  ['unknown status', { ...held, status: 'pending' }],
  ['inherited property name as status', { ...held, status: 'constructor' }],
  ['failed status', { ...held, status: 'failed' }],
  ['truthy ok that is not true', { ...held, ok: 'yes' }],
  ['held without expiry', { ...held, expiresAt: null }],
  ['unreadable expiry', { ...held, expiresAt: 'soon' }],
  ['missing reference', { ...held, reference: null }],
  ['object where text belongs', { ...held, service: { name: 'x' } }],
  ['array', [held]],
])('discards a stale or malformed record: %s', (_, rec) => {
  const st = memory();
  st.setItem('autobath.lastBooking', JSON.stringify(rec));
  expect(loadConfirmation(st)).toBeNull();
  expect(st.raw()).toBe('');
});

test('discards unparseable text and does not store the free-text message', () => {
  const st = memory();
  st.setItem('autobath.lastBooking', '{oops');
  expect(loadConfirmation(st)).toBeNull();
  expect(st.raw()).toBe('');
  saveConfirmation({ ...held, message: 'free text' }, st);
  expect(st.raw()).not.toContain('free text');
});
