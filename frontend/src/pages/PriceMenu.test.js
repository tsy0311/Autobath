import React from 'react';
import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import PriceMenu from './PriceMenu';

test('price menu links on to the booking page (price-to-booking path)', () => {
  const out = renderToStaticMarkup(<StaticRouter location="/price-menu"><PriceMenu /></StaticRouter>);
  expect(out).toMatch(/<a[^>]*href="\/booking"[^>]*>Book an appointment<\/a>/);
});
