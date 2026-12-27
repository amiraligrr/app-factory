const { chromium } = require('/home/amiraligrr/.nvm/versions/node/v24.18.0/lib/node_modules/playwright');
const fs = require('fs');

async function waitEnabled(locator, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (!(await locator.isDisabled().catch(() => true))) return true;
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

(async () => {
  const pkg = process.argv[2];
  const appName = process.argv[3];
  const iconPath = process.argv[4];
  const iconB64 = fs.readFileSync(iconPath).toString('base64');
  const context = await chromium.launchPersistentContext('/tmp/opencode/tapsell-agent-me', {
    headless: true, executablePath: '/snap/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1366, height: 950 }, locale: 'fa-IR',
  });
  const page = context.pages()[0] || await context.newPage();
  const net = [];
  page.on('response', async r => {
    const u = r.url();
    if (/\/web\/user\/file|\/user\/api\/v2\/app/.test(u)) {
      let b=''; try { b=(await r.text()).slice(0,1500); } catch {}
      net.push({ status: r.status(), method: r.request().method(), url: u, body: b });
    }
  });
  page.on('requestfailed', r => { const u=r.url(); if (/web\/user\/file|user\/api\/v2\/app/.test(u)) net.push({status:0, method:r.method(), url:u, body:'FAILED '+(r.failure()?.errorText||'')}); });
  await page.goto('https://app.tapsell.ir/apps/new', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7500);
  await page.locator('input[formcontrolname="packageName"]').fill(pkg);
  await page.waitForTimeout(2800);
  await page.locator('input[formcontrolname="name"]').fill(appName);
  // Inject icon File directly into the hidden input from memory (snap Chromium cannot read host files via FileReader)
  await page.evaluate(({ b64, name }) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], name, { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('input[type="file"]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, { b64: iconB64, name: `${pkg}.png` });
  await page.waitForTimeout(7000);
  console.log('UPLOAD TEXT:', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(-420));
  console.log('NET AFTER UPLOAD:', JSON.stringify(net.map(n => [n.status, n.method, n.url.slice(0,120), n.body.slice(0,150)]), null, 1));
  // platform select
  await page.locator('mat-select[formcontrolname="platform"]').click();
  await page.waitForTimeout(1200);
  const opts = await page.locator('mat-option').allInnerTexts().catch(() => []);
  console.log('PLATFORM OPTIONS:', JSON.stringify(opts));
  const androidIdx = opts.findIndex(t => /Android/i.test(t));
  if (androidIdx >= 0) await page.locator('mat-option').nth(androidIdx).click();
  else await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  // accept rules via native click
  await page.locator('mat-checkbox input[type="checkbox"]').first().evaluate(el => el.click());
  await page.waitForTimeout(600);
  const submit = page.getByRole('button', { name: /ثبت اپلیکیشن/ }).last();
  const enabled = await waitEnabled(submit, 15000);
  console.log('SUBMIT ENABLED:', enabled, 'URL:', page.url());
  if (!enabled) {
    console.log('FORM DISABLED; TEXT:', (await page.locator('body').innerText()).replace(/\n{2,}/g,'\n').slice(-1000));
  } else {
    await submit.click();
    await page.waitForTimeout(9000);
    console.log('AFTER SUBMIT URL:', page.url());
    console.log('AFTER SUBMIT TEXT:', (await page.locator('body').innerText().catch(()=>'')).replace(/\n{2,}/g,'\n').slice(0,1200));
  }
  console.log('\nNET:');
  for (const n of net) {
    console.log(n.status, n.method, n.url.slice(0, 190));
    if (n.url.includes('/user/api/v2/app')) console.log('  RES:', n.body.replace(/\s+/g, ' ').slice(0, 800));
    else console.log('  RES:', n.body.replace(/\s+/g, ' ').slice(0, 500));
  }
  await page.screenshot({ path: `/tmp/opencode/tapsell/add-result-${pkg}.png`, fullPage: true });
  await context.close();
})();
