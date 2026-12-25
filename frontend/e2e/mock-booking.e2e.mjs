// Synthetic browser test, mock mode only. Nothing real is contacted.
//   npx vite build --mode mock --outDir /tmp/autobath-mock-build
//   npx vite preview --host 127.0.0.1 --port 5177 --outDir /tmp/autobath-mock-build &
//   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/mock-booking.e2e.mjs
// playwright-core is not a repo dependency (no browser test runner in this repo yet).
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5177';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`); };

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const hitsOutside = [];

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  const page = await ctx.newPage();
  // Block everything that is not localhost. The only expected external request is the static
  // Font Awesome stylesheet linked in index.html (a pre-existing page asset, no data sent).
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(u.hostname) || !u.protocol.startsWith('http')) return route.continue();
    if (u.hostname !== 'cdnjs.cloudflare.com') hitsOutside.push(route.request().url());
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
const byLabel = (re) => (re) => new RegExp(re).test(document.activeElement?.getAttribute('aria-label') || '');
const byId = (id) => document.activeElement?.id === id;

async function fillBookingKeyboardOnly(page, { double = false } = {}) {
  await page.goto(`${BASE}/booking${page.__qs || ''}`);
  await page.waitForSelector('text=Select Your Service');
  check('mock banner is visible', await page.getByRole('note').filter({ hasText: 'MOCK MODE' }).isVisible());
  // vehicle: SUV is pressed by default; move to Hatchback/Sedan
  check('vehicle buttons expose pressed state', (await page.getByRole('button', { name: 'SUV', pressed: true }).count()) === 1);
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
  const target = Date.now() + 3 * 86400e3;
  const ok = await tabTo(page, (min) => { const l = document.activeElement?.getAttribute('aria-label') || ''; return /\d{4}$/.test(l) && !l.includes('month') && Date.parse(l) >= min; }, target);
  check('tab reaches an enabled day 3+ days ahead (disabled days skipped)', ok);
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

// ---- 1. price menu to booking by keyboard ----
let page = await newPage();
await page.goto(`${BASE}/price-menu`);
check('price menu -> booking: link reachable by Tab', await tabTo(page, byText('Book an appointment'), 'Book an appointment', 200));
await page.keyboard.press('Enter');
await page.waitForURL('**/booking');
check('Enter on the link lands on /booking', page.url().endsWith('/booking'));

// ---- 2. happy path, double-submit with latency ----
page.__qs = '?mockLatency=300';
await fillBookingKeyboardOnly(page, { double: true });
await page.waitForSelector('[data-testid=booking-reference]');
check('confirmation shows reference MOCK-0001 (double submit = one booking)', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');
check('status is Held', (await page.getByTestId('booking-status').textContent()).includes('Held'));
check('24h hold expiry is shown in Malaysia time', /Malaysia time/.test(await page.getByTestId('booking-expiry').textContent()));
check('focus moved to the result heading', await page.evaluate(() => document.activeElement?.id === 'booking-result-title'));
const tree = await page.locator('main, #root').first().ariaSnapshot();
check('screen reader tree: status region + heading + definition list', /status/.test(tree) && /heading "Your slot is held"/.test(tree) && /term|definition/.test(tree), tree.slice(0, 400));
const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
check('no name/email/phone in browser storage', !/Mock Tester|mock\.tester|example\.test/.test(stored), stored);
await page.reload();
await page.waitForSelector('[data-testid=booking-reference]');
check('confirmation survives a refresh', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');
await page.context().close();

// ---- 3. network failure then retry (same single booking) ----
page = await newPage();
page.__qs = '?mockFail=1';
await fillBookingKeyboardOnly(page);
await page.waitForSelector('[role=alert]:has-text("Failed")');
check('failure view announces an alert with status Failed', (await page.getByTestId('booking-status').textContent()).includes('Failed'));
check('failure keeps no stored confirmation', (await page.evaluate(() => sessionStorage.getItem('autobath.lastBooking'))) === null);
check('tab reaches Retry', await tabTo(page, byText('Retry'), 'Retry'));
await page.keyboard.press('Enter');
await page.waitForSelector('[data-testid=booking-reference]');
check('retry succeeds with MOCK-0001 (not a second booking)', (await page.getByTestId('booking-reference').textContent()) === 'MOCK-0001');

// ---- 4. hold expiry flips status to Expired with rebook action ----
await page.clock.install();
await page.reload();
await page.waitForSelector('[data-testid=booking-status]');
await page.clock.fastForward('25:00:00');
await page.waitForFunction(() => document.querySelector('[data-testid=booking-status]')?.textContent.includes('Expired'));
check('after 25h the held record shows Expired + Book again', (await page.getByRole('button', { name: 'Book again' }).count()) === 1);
await page.context().close();

// ---- 5. owner dashboard (mock) ----
page = await newPage();
await page.goto(`${BASE}/admin/mock-dashboard`);
await page.waitForSelector('text=Owner dashboard (mock)');
const dash = await page.locator('main').ariaSnapshot();
check('dashboard has 4 section headings', ['bay schedule', 'Upcoming and expiring holds', 'Confirmation and rebook queue', 'Revenue'].every((h) => dash.includes(h)), dash.slice(0, 600));
check('revenue labelled "mock: payment status not verified"', (await page.getByTestId('revenue-label').textContent()) === 'mock: payment status not verified');
check('3 tables expose captions to screen readers', (await page.locator('caption').count()) === 3);
await page.context().close();

// ---- 6. real admin route is not mounted without auth in mock either ----
page = await newPage();
await page.goto(`${BASE}/admin/dev`);
await page.waitForURL('**/admin/login');
check('/admin/dev still redirects to login (no auth bypass)', page.url().endsWith('/admin/login'));
await page.context().close();

check('no request left localhost (except the static icon stylesheet)', hitsOutside.length === 0, hitsOutside.join(', '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
