// Production bundle against a stubbed API: every request is answered or aborted in this process.
//   REACT_APP_SUPABASE_URL=http://127.0.0.1:5187/synthetic REACT_APP_SUPABASE_KEY=synthetic-anon-key \
//     npx vite build --outDir /tmp/autobath-prod-build
//   npx vite preview --host 127.0.0.1 --port 5187 --strictPort --outDir /tmp/autobath-prod-build &
//   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/live-booking.e2e.mjs
// Never run it on a bundle built with the real configuration; it stops if it sees another API host.
import { hostOnly } from './safeLog.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5187';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const hitsOutside = [];

// inserts: one entry per expected POST: 'ok' | 'conflict' | 'drop' | 'reject' | 'gateway'
async function openReview(inserts) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const api = { posts: 0, reads: 0, booked: [], failReads: false };
  await page.clock.install({ time: new Date('2027-01-10T04:00:00Z') }); // a Sunday; the test books Wednesday 13
  await ctx.route('**/*', (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== new URL(BASE).origin) {
      if (u.protocol.startsWith('http') && u.hostname !== 'cdnjs.cloudflare.com') hitsOutside.push(hostOnly(req.url()));
      return u.protocol.startsWith('http') ? route.abort() : route.continue();
    }
    if (!u.pathname.startsWith('/synthetic/')) return route.continue();
    if (u.pathname.endsWith('/rpc/booked_slots')) {
      api.reads += 1;
      return api.failReads ? route.fulfill({ status: 500, json: { message: 'synthetic outage' } }) : route.fulfill({ json: api.booked });
    }
    if (u.pathname.endsWith('/bookings') && req.method() === 'POST') {
      const step = inserts[api.posts];
      api.posts += 1;
      if (step === 'drop') return route.abort('connectionreset');
      if (step === 'gateway') return route.fulfill({ status: 504, json: { message: 'Upstream response timed out' } });
      if (step === 'conflict') return route.fulfill({ status: 400, json: { code: 'P0001', message: 'Time slot not available' } });
      if (step === 'reject') return route.fulfill({ status: 400, json: { code: 'P0001', message: 'Closed on Tuesdays' } });
      return route.fulfill({ status: 201, body: '' });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(`${BASE}/booking?mockFail=1`); // mock switches must do nothing here
  await page.getByRole('button', { name: /Add-on/i }).first().click();
  // "Part Polish" needs a daytime slot: 60 min, so nothing after 21:00 may be offered.
  await page.locator('[role=button]', { hasText: 'Part Polish' }).click();
  await next(page).click();
  await page.locator('[aria-haspopup=dialog]').click();
  await page.getByRole('button', { name: 'Wednesday, January 13, 2027' }).click();
  await page.getByRole('button', { name: '14:00', exact: true }).click();
  await next(page).click();
  await page.fill('#bk-name', 'Mock Tester');
  await page.fill('#bk-email', 'mock.tester@example.test');
  await next(page).click();
  return { page, api };
}
const next = (page) => page.locator('button.btn', { hasText: /^Next$/ });
const confirm = (page) => page.getByRole('button', { name: 'Confirm Booking' });
const seen = (locator) => locator.first().waitFor({ timeout: 4000 }).then(() => true, () => false);

// Sections use separate browser contexts, so they run at the same time and one failure does not hide the rest.
const section = async (name, run) => {
  try {
    await run();
  } catch (err) {
    check(`${name}: ran to the end`, false, err.name); // name only: Playwright messages can quote page content
  }
};

await Promise.all([
  section('acknowledged request', async () => {
    // ---- acknowledged: toast and a clean wizard, no held claim, nothing stored ----
    const { page, api } = await openReview(['ok']);
    await confirm(page).click();
    check('success: request acknowledged by toast', await seen(page.getByText('Booking request submitted!')));
    check('success: wizard is back at step 1, no held/confirmed view', (await seen(page.getByText('Select Your Service'))) && (await page.locator('#booking-result-title').count()) === 0);
    check('success: no confirmation is stored', (await page.evaluate(() => sessionStorage.length)) === 0);
    check('success: exactly one insert', api.posts === 1);
    await page.evaluate(() => sessionStorage.setItem('autobath.lastBooking', JSON.stringify({ ok: true, reference: 'MOCK-0001', status: 'held', expiresAt: '2099-01-01T00:00:00.000Z' })));
    await page.reload();
    check('a planted mock record is never restored in production', (await seen(page.getByText('Select Your Service'))) && (await page.locator('#booking-result-title').count()) === 0);
    await page.context().close();
  }),

  section('direct conflict', async () => {
    // ---- direct conflict: back to the picker with fresh, still daytime-only slots ----
    const { page, api } = await openReview(['conflict', 'ok']);
    api.booked = [{ time_slot: '14:00', duration_minutes: 60 }];
    const readsBefore = api.reads;
    await confirm(page).click();
    check('conflict: picker shown', await seen(page.getByRole('group', { name: /Available time slots/ })));
    check('conflict: availability was read again', api.reads === readsBefore + 1);
    const slots = await page.getByRole('group', { name: /Available time slots/ }).getByRole('button').allTextContents();
    check('conflict: lost slot is gone, others remain', slots.length > 0 && !slots.includes('14:00'));
    check('conflict: daytime limit still applies', slots.length > 0 && slots.every((s) => s <= '21:00'), `latest: ${slots.at(-1)}`);
    check('conflict: Next disabled until a new choice', await next(page).isDisabled());
    await page.context().close();
  }),

  section('refresh failure', async () => {
    // ---- conflict, then the refresh fails ----
    const { page, api } = await openReview(['conflict']);
    api.failReads = true;
    await confirm(page).click();
    check('refresh failure: says times could not load', await seen(page.getByText('We could not load the available times.')));
    check('refresh failure: no old options, Next disabled', (await page.getByRole('button', { name: '14:00', exact: true }).count()) === 0 && (await next(page).isDisabled()));
    api.failReads = false;
    await page.getByRole('button', { name: 'Try again' }).click({ timeout: 2000 }).catch(() => {});
    check('refresh failure: Try again recovers', await seen(page.getByRole('group', { name: /Available time slots/ })));
    await page.context().close();
  }),

  section('no answer', async () => {
    // ---- no answer: unknown outcome, no second request possible ----
    const { page, api } = await openReview(['drop', 'ok']);
    await confirm(page).click();
    check('no answer: outcome reported as unknown', await seen(page.getByRole('alert').filter({ hasText: 'We could not confirm your booking' })));
    check('no answer: never claims it was not sent', (await page.getByText('not sent').count()) === 0);
    check('no answer: no Retry, Confirm is disabled', (await page.getByRole('button', { name: 'Retry' }).count()) === 0 && (await confirm(page).isDisabled({ timeout: 1000 }).catch(() => false)));
    check('no answer: one insert only', api.posts === 1);
    await page.context().close();
  }),

  section('gateway timeout', async () => {
    // ---- 504: the insert may have committed, so it is unknown and a changed slot cannot be sent either ----
    const { page, api } = await openReview(['gateway', 'ok']);
    const alert = page.getByRole('alert').filter({ hasText: 'We could not confirm your booking' });
    await confirm(page).click();
    check('gateway timeout: outcome reported as unknown', await seen(alert));
    check('gateway timeout: never claims the booking failed', (await page.getByText('Booking failed').count()) === 0);
    check('gateway timeout: Confirm is disabled', await confirm(page).isDisabled({ timeout: 1000 }).catch(() => false));
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await back.click();
    await back.click();
    await page.getByRole('button', { name: '16:30', exact: true }).click();
    await next(page).click();
    await next(page).click();
    check('gateway timeout: still blocked with another slot', (await seen(alert)) && (await confirm(page).isDisabled({ timeout: 1000 }).catch(() => false)));
    await confirm(page).click({ force: true, timeout: 1000 }).catch(() => {});
    check('gateway timeout: one insert only', api.posts === 1);
    await page.context().close();
  }),

  section('definite rejection', async () => {
    // ---- definite rejection: details kept, may correct and send again ----
    const { page, api } = await openReview(['reject', 'ok']);
    await confirm(page).click();
    check('rejected: server reason shown', await seen(page.getByText('Booking failed: Closed on Tuesdays')));
    check('rejected: still on review with Confirm enabled', await confirm(page).isEnabled({ timeout: 1000 }).catch(() => false));
    await page.context().close();
  }),

  section('mock route', async () => {
    // ---- mock route is absent ----
    const page = await (await browser.newContext()).newPage();
    await page.route('**/*', (route) => (new URL(route.request().url()).origin === new URL(BASE).origin ? route.continue() : route.abort()));
    await page.goto(`${BASE}/admin/mock-dashboard`);
    check('mock dashboard route is 404 in production', await seen(page.getByText('404 - Page Not Found')));
  }),
]);

check('no request left localhost (except the static icon stylesheet)', hitsOutside.length === 0, [...new Set(hitsOutside)].join(', '));
await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
