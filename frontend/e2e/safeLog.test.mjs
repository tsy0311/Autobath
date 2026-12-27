import { test, expect } from 'vitest';
import { leakedFields, hostOnly } from './safeLog.mjs';

const needles = { name: /Mock Tester/, email: /example\.test/ };

test('names the leaking field and never returns the stored value', () => {
  const entries = [['autobath.lastBooking', '{"service":"Wash","who":"Mock Tester"}'], ['other', 'a@example.test'], ['clean', 'ok']];
  const out = leakedFields(entries, needles);
  expect(out).toEqual(['name in autobath.lastBooking', 'email in other']);
  expect(out.join()).not.toMatch(/Mock Tester|example\.test/);
});

test('a key that itself holds the value is reported without it', () => {
  expect(leakedFields([['a@example.test', 'x']], needles)).toEqual(['email in a storage key']);
});

test('hostOnly drops path, query, fragment and credentials', () => {
  expect(hostOnly('https://u:p@host.example/path?email=a@example.test#frag')).toBe('host.example');
});
