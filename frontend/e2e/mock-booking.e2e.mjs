// Synthetic browser test, mock mode only. Nothing real is contacted.
//   npx vite build --mode mock --outDir /tmp/autobath-mock-build
//   npx vite preview --host 127.0.0.1 --port 5177 --outDir /tmp/autobath-mock-build &
//   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/mock-booking.e2e.mjs
// playwright-core is not a repo dependency (no browser test runner in this repo yet).
import { hostOnly, leakedFields } from './safeLog.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5177';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`); };

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const hitsOutside = [];

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  // Block everything that is not localhost. The only expected external request is the static
  // Font Awesome stylesheet linked in index.html (a pre-existing page asset, no data sent).
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(u.hostname) || !u.protocol.startsWith('http')) return route.continue();
    if (u.hostname !== 'cdnjs.cloudflare.com') hitsOutside.push(hostOnly(route.request().url()));
    return route.abort();
  });
  return page;
}

// Press Tab until `pred` (run in the page on document.activeElement) is true.
async function tabTo(page, pred, arg, max = 120) {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate(pred, arg)) return true;
    await page.keyboard.press('Tab');
  }
  return false;
}
const byText = (t) => (t) => (document.activeElement?.textContent || '').trim() === t;
const byLabel = () => (re) => new RegExp(re).test(document.activeElement?.getAttribute('aria-label') || '');
const byId = (id) => document.activeElement?.id === id;

// All dates follow the page's clock, which a test may have frozen.
const threeDaysAhead = (page) => page.evaluate(() => {
  const d = new Date(Date.now() + 3 * 86400e3);
  return { month: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }), label: d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) };
});

async function fillBookingKeyboardOnly(page, { double = false, goto = true, day } = {}) {
  if (goto) await page.goto(`${BASE}/booking${page.__qs || ''}`);
  await page.waitForSelector('text=Select Your Service');
  check('mock banner is visible', await page.getByRole('note').filter({ hasText: 'MOCK MODE' }).isVisible());
  // vehicle: SUV is pressed by default; move to Hatchback/Sedan
  if (goto) check('vehicle buttons expose pressed state', (await page.getByRole('button', { name: 'SUV', pressed: true }).count()) === 1);
  check('tab reaches Hatchback/Sedan', await tabTo(page, byText('Hatchback/Sedan'), 'Hatchback/Sedan'));
  await page.keyboard.press('Space');
  check('Space selects vehicle (aria-pressed)', (await page.getByRole('button', { name: 'Hatchback/Sedan', pressed: true }).count()) === 1);
  // package card is a div[role=button]
  check('tab reaches package card', await tabTo(page, (t) => document.activeElement?.getAttribute('role') === 'button' && document.activeElement.textContent.includes(t), 'Basic Wash'));
  await page.keyboard.press('Enter');
  check('Enter selects package card', (await page.locator('[role=button][aria-pressed=true]').filter({ hasText: 'Basic Wash' }).count()) === 1);
  check('tab reaches Next', await tabTo(page, byText('Next'), 'Next'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=Choose Date & Time');
  // date via calendar dialog, keyboard only
  check('tab reaches date button', await tabTo(page, () => document.activeElement?.getAttribute('aria-haspopup') === 'dialog'));
  await page.keyboard.press('Enter');
  check('calendar opens as labelled dialog', await page.getByRole('dialog', { name: 'Choose date' }).isVisible());
  const target = day ?? await threeDaysAhead(page);
  const dialog = page.getByRole('dialog', { name: 'Choose date' });
  for (let i = 0; i < 2 && !(await dialog.getByText(target.month, { exact: true }).count()); i++) {
    check('tab reaches Next month', await tabTo(page, byLabel('^Next month$'), '^Next month$'));
    await page.keyboard.press('Enter');
  }
  check('tab reaches the day 3 days ahead (disabled days skipped)', await tabTo(page, byLabel(`^${target.label}$`), `^${target.label}$`));
  await page.keyboard.press('Enter');
  await page.waitForSelector('button[aria-pressed]:has-text("14:00")');
  check('slots are a labelled group', (await page.getByRole('group', { name: /Available time slots/ }).count()) === 1);
  check('tab reaches 14:00 slot', await tabTo(page, byText('14:00'), '14:00'));
  await page.keyboard.press('Space');
  check('slot shows pressed', (await page.getByRole('button', { name: '14:00', pressed: true }).count()) === 1);
  check('tab reaches Next (step 2)', await tabTo(page, byText('Next'), 'Next'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#bk-name');
  // details: labelled inputs
  check('name input has an accessible label', (await page.getByLabel('Your Name *').count()) === 1);
  check('tab reaches name', await tabTo(page, byId, 'bk-name'));
  await page.keyboard.type('Mock Tester');
  check('tab reaches email', await tabTo(page, byId, 'bk-email'));
  await page.keyboard.type('mock.tester@example.test');
  check('tab reaches Next (step 3)', await tabTo(page, byText('Next'), 'Next'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=Review & Confirm');
  check('step indicator marks current step', (await page.locator('[aria-current=step]').count()) === 1);
  check('tab reaches Confirm Booking', await tabTo(page, byText('Confirm Booking'), 'Confirm Booking'));
  if (double) { await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); } else await page.keyboard.press('Enter');
}

// Sections use separate browser contexts, so they run at the same time and one failure does not hide the rest.
const section = async (name, run) => {
  try {
    await run();
  } catch (err) {
    check(`${name}: ran to the end`, false, err.name); // name only: Playwright messages can quote page content
  }
};

// ---- 4b. conflicts: direct, and on the retry after a network failure ----
const conflictSections = [['direct conflict', '?mockConflict=1'], ['retry then conflict', '?mockFail=1&mockConflict=1']].map(([name, qs]) => section(name, async () => {
  const page = await newPage();
  page.__qs = qs;
  await fillBookingKeyboardOnly(page);
  if (qs.includes('mockFail')) await page.getByRole('button', { name: 'Retry' }).click();
  const backOnPicker = await page.getByRole('group', { name: /Available time slots/ }).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(`${name}: slot picker is shown and the failure view is gone`, backOnPicker && (await page.locator('#booking-result-title').count()) === 0);
  check(`${name}: the lost slot is not offered`, backOnPicker && (await page.getByRole('button', { name: '14:00' }).count()) === 0);
  const next = page.locator('button.btn', { hasText: /^Next$/ });
  check(`${name}: Next stays disabled until a new slot is chosen`, backOnPicker && (await next.isDisabled()));
  if (backOnPicker) {
    await page.getByRole('button', { name: '16:30' }).click();
    await next.click();
    await next.click();
    await page.getByRole('button', { name: 'Confirm Booking' }).click();
    await page.waitForSelector('[data-testid=booking-reference]');
  }
  check(`${name}: a new slot can then be booked`, (await page.getByTestId('booking-status').textContent({ timeout: 1000 }).catch(() => '')).includes('Held'));
  await page.context().close();
}));

await Promise.all([
  section('price menu to confirmation', async () => {
    // ---- 1. price menu to booking by keyboard ----
    const page = await newPage();
    await page.goto(`${BASE}/price-menu`);
    check('price menu -> booking: link reachable by Tab', await tabTo(page, byText('Book an appointment'), 'Book an appointment', 200));
    await page.keyboard.press('Enter');
    await page.waitForURL('**/booking');
    check('Enter on the link lands on /booking', page.url().endsWith('/booking'));

    // ---- 2. happy path, double-submit with latency; clock frozen at a month end so the day is on the next page ----
    await page.clock.setFixedTime(new Date('2027-01-30T04:00:00Z'));
    page.__qs = '?mockLatency=300';
    await fillBookingKeyboardOnly(page, { double: true });
    await page.waitForSelector('[data-testid=booking-reference]');
    check('confirmation shows reference MOCK-0001 (double submit = one booking)', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');
    check('status is Held', (await page.getByTestId('booking-status').textContent()).includes('Held'));
    check('24h hold expiry is shown in Malaysia time', /Malaysia time/.test(await page.getByTestId('booking-expiry').textContent()));
    check('focus moved to the result heading', await page.evaluate(() => document.activeElement?.id === 'booking-result-title'));
    const tree = await page.locator('main, #root').first().ariaSnapshot();
    check('screen reader tree: status region + heading + definition list', /status/.test(tree) && /heading "Your slot is held"/.test(tree) && /term|definition/.test(tree));
    const stored = await page.evaluate(() => [...Object.entries(sessionStorage), ...Object.entries(localStorage)]);
    const leaks = leakedFields(stored, { name: /Mock Tester/, email: /mock\.tester|example\.test/ });
    check('no name or email in browser storage', leaks.length === 0, leaks.join(', '));
    await page.reload();
    await page.waitForSelector('[data-testid=booking-reference]');
    check('confirmation survives a refresh', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');
    await page.context().close();
  }),

  section('network failure and retry', async () => {
    // ---- 3. network failure then retry (same single booking) ----
    const page = await newPage();
    page.__qs = '?mockFail=1';
    await fillBookingKeyboardOnly(page);
    await page.waitForSelector('[role=alert]:has-text("We could not confirm your booking")');
    check('no answer: alert says the outcome is unknown, not that nothing was sent', (await page.getByTestId('booking-status').textContent()).includes('Unknown') && (await page.getByText('not sent').count()) === 0);
    check('failure keeps no stored confirmation', (await page.evaluate(() => sessionStorage.getItem('autobath.lastBooking'))) === null);
    check('tab reaches Retry', await tabTo(page, byText('Retry'), 'Retry'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid=booking-reference]');
    check('retry succeeds with MOCK-0001 (not a second booking)', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');

    await page.context().close();
  }),

  section('hold expiry and rebooking', async () => {
    // ---- 4. hold expiry flips status to Expired; booking the same thing again is a new booking ----
    const page = await newPage();
    await page.clock.install({ time: new Date('2027-01-10T04:00:00Z') });
    await page.goto(`${BASE}/booking`);
    const sameDay = await threeDaysAhead(page);
    await fillBookingKeyboardOnly(page, { goto: false, day: sameDay });
    await page.waitForSelector('[data-testid=booking-reference]');
    await page.clock.fastForward('25:00:00');
    await page.waitForFunction(() => document.querySelector('[data-testid=booking-status]')?.textContent.includes('Expired'));
    check('after 25h the held record shows Expired + Book again', (await page.getByRole('button', { name: 'Book again' }).count()) === 1);
    await page.getByRole('button', { name: 'Book again' }).click();
    await fillBookingKeyboardOnly(page, { goto: false, day: sameDay });
    await page.waitForSelector('[data-testid=booking-reference]');
    check('identical details after Book again make a new booking (MOCK-0002), not a replay', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0002');
    await page.context().close();
  }),

  section('owner dashboard', async () => {
    // ---- 5. owner dashboard (mock) ----
    const page = await newPage();
    await page.clock.install({ time: new Date('2027-01-10T04:00:00Z') });
    await page.goto(`${BASE}/admin/mock-dashboard`);
    await page.waitForSelector('text=Owner dashboard (mock)');
    const dash = await page.locator('main').ariaSnapshot();
    const missing = ['bay schedule', 'Upcoming and expiring holds', 'Confirmation and rebook queue', 'Revenue'].filter((h) => !dash.includes(h));
    check('dashboard has 4 section headings', missing.length === 0, `missing: ${missing.join(', ')}`);
    check('revenue labelled "mock: payment status not verified"', (await page.getByTestId('revenue-label').textContent()) === 'mock: payment status not verified');
    check('3 tables expose captions to screen readers', (await page.locator('caption').count()) === 3);
    const shows = (text) => page.getByText(text).waitFor({ timeout: 3000 }).then(() => true, () => false);
    await page.clock.fastForward('03:00:00');
    check('a visible hold lapses into the rebook queue as time passes', await shows('To rebook, hold lapsed (2)'));
    await page.clock.fastForward('24:00:00');
    check('the displayed shop day rolls over', await shows("Today's bay schedule (2027-01-11)"));
    await page.context().close();
  }),

  section('admin route', async () => {
    // ---- 6. real admin route is not mounted without auth in mock either ----
    const page = await newPage();
    await page.goto(`${BASE}/admin/dev`);
    await page.waitForURL('**/admin/login');
    check('/admin/dev still redirects to login (no auth bypass)', page.url().endsWith('/admin/login'));
    await page.context().close();
  }),

  ...conflictSections,
]);

check('no request left localhost (except the static icon stylesheet)', hitsOutside.length === 0, [...new Set(hitsOutside)].join(', '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
