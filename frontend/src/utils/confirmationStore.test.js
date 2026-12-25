import { test, expect } from 'vitest';
import { saveConfirmation, loadConfirmation, clearConfirmation } from './confirmationStore';

const memory = () => {
  const m = new Map();
  return { setItem: (k, v) => m.set(k, v), getItem: (k) => m.get(k) ?? null, removeItem: (k) => m.delete(k), raw: () => [...m.values()].join('') };
};

test('stores the confirmation without personal details', () => {
  const st = memory();
  saveConfirmation({ ok: true, reference: 'R1', status: 'held', date: '2027-01-12', timeSlot: '14:00', name: 'Ann', email: 'ann@example.test', phone: '012', notes: 'x' }, st);
  expect(st.raw()).not.toMatch(/Ann|ann@example|012|"notes"/);
  expect(loadConfirmation(st)).toMatchObject({ reference: 'R1', status: 'held' });
});

test('a failed attempt is not restored after refresh; clear removes the record', () => {
  const st = memory();
  saveConfirmation({ ok: false, status: 'failed', kind: 'network', message: 'm' }, st);
  expect(loadConfirmation(st)).toBeNull();
  saveConfirmation({ ok: true, reference: 'R1', status: 'held' }, st);
  clearConfirmation(st);
  expect(loadConfirmation(st)).toBeNull();
});

test('blocked storage never throws', () => {
  const blocked = { setItem() { throw new Error('denied'); }, getItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  expect(() => saveConfirmation({ ok: true }, blocked)).not.toThrow();
  expect(loadConfirmation(blocked)).toBeNull();
  expect(() => clearConfirmation(blocked)).not.toThrow();
});
