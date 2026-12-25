import { test, expect } from 'vitest';
import { bookingWindow, isBookableDate } from './bookingWindow';
test('shop date uses Kuala Lumpur and includes date 60, not 61', () => {
  const clock = new Date('2026-12-31T16:30:00Z');
  expect(bookingWindow(clock)).toEqual({today:'2027-01-01', max:'2027-03-02'});
  expect(isBookableDate('2026-12-31',clock)).toBe(false);
  expect(isBookableDate('2027-03-02',clock)).toBe(true);
  expect(isBookableDate('2027-03-03',clock)).toBe(false);
});
