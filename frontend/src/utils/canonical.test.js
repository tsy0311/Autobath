import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { canonicalUrl } from './canonical';

test('each indexable page declares its own address, and the shared HTML declares none', () => {
  for (const path of ['/', '/products', '/price-menu', '/booking', '/faq', '/contact', '/product/7']) {
    expect(canonicalUrl(path)).toBe(`https://autobath.vercel.app${path}`);
  }
  expect(canonicalUrl('/home')).toBe('https://autobath.vercel.app/');
  expect(canonicalUrl('/booking/')).toBe('https://autobath.vercel.app/booking');
  for (const path of ['/cart', '/gallery', '/admin/login', '/quick-booking/token', '/nope']) {
    expect(canonicalUrl(path)).toBeNull();
  }
  expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).not.toMatch(/rel="canonical"|og:url/);
});
