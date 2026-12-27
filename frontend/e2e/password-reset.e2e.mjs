// Synthetic browser test of /admin/reset-password. Supabase is mocked and every outside host is blocked.
//   REACT_APP_SUPABASE_URL=https://supabase.example.test REACT_APP_SUPABASE_KEY=sb_publishable_synthetic \
//     npx vite build --outDir /tmp/autobath-reset-build
//   npx vite preview --host 127.0.0.1 --port 5178 --outDir /tmp/autobath-reset-build &
//   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/password-reset.e2e.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5178';
let failed = 0;
const check = (name, ok) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };

const user = { id: '00000000-0000-0000-0000-000000000001', email: 'admin@example.test' };
const claims = { sub: user.id, exp: 4102444800, amr: [{ method: 'otp', timestamp: 1 }] };
const token = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2ln`;
const LINK = `${BASE}/admin/reset-password#access_token=${token}&refresh_token=r&type=recovery`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const errors = [];

async function newPage(answerAfter) {
  const context = await browser.newContext();
  const calls = [];
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(u.hostname)) return route.continue();
    if (u.hostname !== 'supabase.example.test') return route.abort();
    if (route.request().method() !== 'OPTIONS') calls.push(`${route.request().method()} ${u.pathname}${u.search}`);
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS' || u.pathname.endsWith('/logout')) return route.fulfill({ status: 204, headers });
    if (answerAfter) await answerAfter;
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(user) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  return { page, calls };
}

const form = (page) => page.locator('#new-password');
const noLink = (page) => page.getByText('To set a new password, open the reset link from your email.');

{
  const { page } = await newPage();
  await page.goto(LINK);
  await form(page).waitFor();
  check('the link opens the form and leaves no token in the address', !page.url().includes('access_token'));
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  // The address changes before the next page renders, so wait for the login page itself.
  await page.getByRole('link', { name: 'Forgot password?' }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Set a new password' }).waitFor();
  await noLink(page).waitFor({ timeout: 3000 }).catch(() => {});
  check('Back after leaving does not reopen the form', (await noLink(page).isVisible()) && (await form(page).count()) === 0);
}
{
  const { page, calls } = await newPage();
  await page.goto(LINK);
  await form(page).fill('a-long-new-password');
  await page.locator('#repeat-password').fill('a-long-new-password');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.waitForURL('**/admin/login');
  await page.getByText('Password changed. Please sign in.').waitFor();
  check('success reads the user, sets the password and signs out every session, with no other request',
    calls.join() === 'GET /auth/v1/user,PUT /auth/v1/user,POST /auth/v1/logout?scope=global');
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  check('the token is in no storage or cookie', !stored.includes(token));
}
{
  let answer;
  const { page, calls } = await newPage(new Promise((resolve) => { answer = resolve; }));
  await page.goto(LINK);
  await page.getByText('Checking your reset link...').waitFor();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).waitFor();
  answer();
  await page.goBack();
  await noLink(page).waitFor({ timeout: 3000 }).catch(() => {});
  check('a late answer after leaving does not open the form', (await noLink(page).isVisible()) && (await form(page).count()) === 0 && calls.length === 1);
}
check('no page errors', errors.length === 0);
await browser.close();
process.exit(failed ? 1 : 0);
