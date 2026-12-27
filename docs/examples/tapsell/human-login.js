const { chromium } = require('/home/amiraligrr/.nvm/versions/node/v24.18.0/lib/node_modules/playwright');
const fs = require('fs');

(async () => {
  const email = process.env.TAPSELL_USER || '';
  const password = process.env.TAPSELL_PASS || '';
  const context = await chromium.launchPersistentContext('/tmp/opencode/tapsell-agent-me', {
    headless: false,
    executablePath: '/snap/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1300,900', '--window-position=80,60'],
    viewport: { width: 1300, height: 860 },
    locale: 'fa-IR',
  });
  const page = context.pages()[0] || await context.newPage();
  // Start from the real publisher panel; it redirects to accounts.tapsell.ir with redirect=app.tapsell.ir
  await page.goto('https://app.tapsell.ir/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  // Wait until the login form appears (redirect via SSO takes a few seconds)
  let deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await page.locator('input[name="username"]').count()) break;
    await page.waitForTimeout(800);
  }
  const userInput = page.locator('input[name="username"], input[type="text"]').first();
  const passInput = page.locator('input[name="password"], input[type="password"]').first();
  if (!(await userInput.count())) {
    console.log('ERR login form not found; url=' + page.url());
    process.exit(1);
  }
  await userInput.fill(email);
  await passInput.fill(password);
  await page.waitForTimeout(200);
  await page.locator('#Accounts_Login').click().catch(() => {});
  await page.waitForTimeout(5000);
  const body0 = await page.locator('body').innerText().catch(() => '');
  console.log('WINDOW_READY url=' + page.url() + ' captcha=' + (/پازل|آرک‌کپچا|ARCaptcha/i.test(body0) ? 'visible' : 'not-detected'));
  deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    if (page.isClosed()) { console.log('WINDOW_CLOSED'); process.exit(2); }
    await page.waitForTimeout(1500);
    const url = page.url();
    const body = await page.locator('body').innerText().catch(() => '');
    const onApp = /^https?:\/\/app\.tapsell\.ir\//.test(url);
    const stillLogin = /accounts\.tapsell\.ir\/login|accounts\.tapsell\.ir\/?\?/.test(url) && /ورود|رمز عبور|پازل/.test(body);
    const hasPanel = /اپلیکیشن|داشبورد|کمپین|درآمد|تبلیغ/.test(body);
    if (onApp && !stillLogin && hasPanel) {
      await page.waitForTimeout(5000);
      // wait a bit more for token exchange to finish and URL to settle
      const cookies = await context.cookies();
      fs.writeFileSync('/tmp/opencode/tapsell-cookies.json', JSON.stringify(cookies, null, 1), { mode: 0o600 });
      fs.chmodSync('/tmp/opencode/tapsell-cookies.json', 0o600);
      await context.storageState({ path: '/tmp/opencode/tapsell-state.json' });
      fs.chmodSync('/tmp/opencode/tapsell-state.json', 0o600);
      console.log('LOGIN_SUCCESS url=' + page.url());
      const snippet = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400);
      console.log('PAGE_TEXT ' + snippet);
      await context.close();
      process.exit(0);
    }
  }
  console.log('LOGIN_TIMEOUT');
  await context.close().catch(() => {});
  process.exit(3);
})().catch(err => {
  console.log('ERR ' + String(err?.message || err).slice(0, 500));
  process.exit(1);
});
