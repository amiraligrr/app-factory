#!/usr/bin/env node
/**
 * Autonomous web key-extraction agent (runs on host with Playwright + Chromium).
 * Called by scripts/build-runner.mjs POST /agent/keys with JSON payload on stdin.
 * Handles Tapsell panel (create app/zones -> appKey + zone IDs) and Myket panel
 * (billing RSA public key, products). Returns JSON {ok, answers, message, stage}.
 * Never logs credentials or tokens.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const OC_TMP = process.env.APPFACTORY_TMP_DIR || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : '/tmp/opencode');
function loadPlaywright() {
  try { return require('playwright'); } catch { /* try global */ }
  const roots = [process.env.NODE_PATH, '/usr/lib/node_modules', '/usr/local/lib/node_modules'].filter(Boolean);
  for (const root of String(roots.join(path.delimiter)).split(path.delimiter)) {
    try { return require(path.join(root, 'playwright')); } catch { /* next */ }
  }
  throw new Error('playwright not found on host runner');
}
const readStdin = () => new Promise((resolve, reject) => {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { raw += chunk; });
  process.stdin.on('end', () => resolve(raw));
  process.stdin.on('error', reject);
});
const log = [];
const stage = (name, extra = {}) => { log.push(name); process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), stage: name, ...extra }) + '\n'); };
const clean = (s, n = 1200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

async function launch(playwright, profileDir) {
  const { chromium } = playwright;
  const executablePath = process.env.KEY_AGENT_CHROMIUM || ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(f => fs.existsSync(f));
  const dir = /^\/home\//.test(profileDir) ? path.join(OC_TMP, path.basename(profileDir)) : profileDir;
  fs.mkdirSync(dir, { recursive: true });
  try {
    return await chromium.launchPersistentContext(dir, { headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1400, height: 980 } });
  } catch {
    return chromium.launchPersistentContext(path.join(OC_TMP, `${path.basename(dir)}-run-${Date.now()}`), { headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1400, height: 980 } });
  }
}

async function visible(page, selector) {
  const loc = page.locator(selector).first();
  return (await loc.count()) > 0 && await loc.isVisible().catch(() => false);
}

async function tryLogin(page, username, password) {
  if (!username || !password) return false;
  const inputs = page.locator('input:not([type="file"]):not([type="hidden"])');
  const count = Math.min(await inputs.count(), 12);
  let filledUser = false;
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const type = (await el.getAttribute('type').catch(() => '')) || 'text';
    if (/password/i.test(type)) { await el.fill(password); }
    else if (!filledUser) { await el.fill(username); filledUser = true; }
  }
  const btn = page.getByRole('button', { name: /ورود|ادامه|Submit|Login|Sign in/ }).last();
  if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
  await page.waitForTimeout(3500);
  // Some panels show password on a second step after email.
  if (await page.locator('input[type="password"]').count() && !(await page.locator('input[type="password"]').first().inputValue().catch(() => ''))) {
    await page.locator('input[type="password"]').first().fill(password).catch(() => {});
    await page.getByRole('button', { name: /ورود|ادامه|Submit|Login/ }).last().click().catch(() => {});
    await page.waitForTimeout(3500);
  }
  return true;
}

async function clickFirstText(page, regex) {
  const loc = page.getByRole('button', { name: regex }).or(page.getByRole('link', { name: regex })).first();
  if (await loc.count() && await loc.isVisible().catch(() => false)) { await loc.click().catch(() => {}); return true; }
  const text = page.getByText(regex).first();
  if (await text.count() && await text.isVisible().catch(() => false)) { await text.click().catch(() => {}); return true; }
  return false;
}

async function fillByHints(page, values) {
  const inputs = page.locator('input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="password"]), textarea');
  const count = Math.min(await inputs.count(), 40);
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    if ((await el.inputValue().catch(() => '')).trim()) continue;
    const ctx = await el.evaluate(elm => [elm.getAttribute('name') || '', el.getAttribute('placeholder') || '', el.getAttribute('aria-label') || '', el.closest('label')?.innerText || el.parentElement?.parentElement?.innerText || ''].join(' ').toLowerCase()).catch(() => '');
    for (const [re, val] of values) {
      if (re.test(ctx) && val) { await el.fill(String(val)).catch(() => {}); await page.waitForTimeout(120); break; }
    }
  }
}

async function selectOptions(page, wanted) {
  // native select
  const selects = page.locator('select');
  for (let i = 0; i < Math.min(await selects.count(), 8); i++) {
    const sel = selects.nth(i);
    if (!(await sel.isVisible().catch(() => false))) continue;
    const opts = await sel.locator('option').evaluateAll(els => els.map(e => ({ value: e.value, t: (e.innerText || '').trim() })));
    const match = opts.find(o => wanted.some(w => w.test(o.t))) || opts.find(o => o.value);
    if (match) await sel.selectOption(match.value).catch(() => {});
  }
  // Angular material / custom selects
  const mats = page.locator('mat-select, [role="combobox"]');
  for (let i = 0; i < Math.min(await mats.count(), 8); i++) {
    const m = mats.nth(i);
    if (!(await m.isVisible().catch(() => false))) continue;
    const current = clean(await m.innerText().catch(() => ''), 80);
    if (current && !/انتخاب|select|platform|پلتفرم/i.test(current)) continue;
    await m.click().catch(() => {});
    await page.waitForTimeout(400);
    const opts = page.locator('mat-option, [role="option"]');
    const n = Math.min(await opts.count(), 50);
    let idx = -1; let first = -1;
    for (let j = 0; j < n; j++) {
      const t = clean(await opts.nth(j).innerText().catch(() => ''), 80);
      if (!t) continue;
      if (first < 0) first = j;
      if (wanted.some(w => w.test(t))) { idx = j; break; }
    }
    const pick = idx >= 0 ? idx : first;
    if (pick >= 0) await opts.nth(pick).click().catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function handleTapsell(page, payload) {
  stage('tapsell:open');
  await page.goto('https://panel.tapsell.ir/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3500);
  let body = await page.locator('body').innerText().catch(() => '');
  const loginPage = /ورود|رمز عبور|ایمیل|شماره موبایل/.test(body) && (await visible(page, 'input[type="password"]') || await visible(page, 'input[type="email"]') || /login/i.test(page.url()));
  if (loginPage && !(await page.locator('a[href*="dashboard"], nav').count())) {
    if (!payload.username || !payload.password) {
      return { ok: false, needsLogin: true, stage: 'tapsell:login', message: 'پنل تپسل لاگین نیست. نام کاربری و رمز پنل تپسل را در پرسشنامه `(یا در پروفایل ${OC_TMP}/tapsell-profile)` وارد کن تا عامل وب ادامه دهد.', log };
    }
    await tryLogin(page, payload.username, payload.password);
    await page.waitForTimeout(3000);
    body = await page.locator('body').innerText().catch(() => '');
    if (/کد تایید|کد تأیید|OTP|رمز یکبار/.test(body)) return { ok: false, needsOtp: true, stage: 'tapsell:otp', message: 'پنل تپسل کد تأیید می‌خواهد؛ لطفاً یک‌بار در مرورگر لاگین کن یا کد را وارد کن.', log };
    if (await visible(page, 'input[type="password"]')) return { ok: false, needsLogin: true, stage: 'tapsell:login', message: 'ورود خودکار به پنل تپسل ناموفق بود؛ نام کاربری/رمز را بررسی کن.', log };
  }
  stage('tapsell:dashboard');
  // Try to find the app list / add app flow.
  let opened = false;
  for (const re of [/برنامه.{0,12}جدید/, /افزودن برنامه/, /ایجاد برنامه/, /Add App/i, /برنامه‌ها/]) {
    if (await clickFirstText(page, re)) { await page.waitForTimeout(2500); opened = true; if (/برنامه.{0,12}جدید|افزودن برنامه|ایجاد برنامه|Add App/i.test(String(re))) break; }
  }
  let text = await page.locator('body').innerText().catch(() => '');
  if (!/برنامه.{0,12}جدید|افزودن برنامه|ایجاد برنامه|نام برنامه|package/i.test(text)) {
    return { ok: false, stage: 'tapsell:navigate', message: `بخش مدیریت برنامه‌های تپسل پیدا نشد. متن صفحه: ${clean(text, 260)}`, log };
  }
  // Fill app creation form if present.
  await fillByHints(page, [
    [/نام برنامه|app.?name|title/i, payload.appName],
    [/package|پکیج|شناسه بسته|bundle/i, payload.packageName],
    [/توضیح|description/i, clean(payload.description, 300)],
    [/نام پکیج|نام لاتین|english/i, String(payload.packageName || '').split('.').pop()],
  ]);
  await selectOptions(page, [/اندروید|android/i]);
  // upload icon if provided
  if (payload.iconPath && fs.existsSync(payload.iconPath)) {
    const files = page.locator('input[type="file"]');
    if (await files.count()) await files.first().setInputFiles(payload.iconPath).catch(() => {});
  }
  const submit = page.getByRole('button', { name: /ثبت|ایجاد|ذخیره|ادامه|ساخت|Submit|Create/ }).last();
  if (await submit.isVisible().catch(() => false)) { await submit.click().catch(() => {}); await page.waitForTimeout(4500); }
  await page.waitForTimeout(2000);
  text = await page.locator('body').innerText().catch(() => '');
  // Go back to apps list if needed and scan UUIDs.
  if (!UUID_RE.test(text) && page.url().endsWith('panel.tapsell.ir/')) {
    await clickFirstText(page, /برنامه‌ها|اپلیکیشن‌ها/); await page.waitForTimeout(2500);
    text = await page.locator('body').innerText().catch(() => '');
  }
  let ids = Array.from(new Set(text.match(UUID_RE) || []));
  // Open the app detail if no key visible yet.
  if (!ids.length) {
    await clickFirstText(page, new RegExp(String(payload.appName || '').split(' ')[0]));
    await page.waitForTimeout(3000);
    text = await page.locator('body').innerText().catch(() => '');
    ids = Array.from(new Set(text.match(UUID_RE) || []));
  }
  stage('tapsell:zones');
  // Try adding ad zones; collect any UUIDs surfaced.
  const zones = { bannerZoneId: '', nativeZoneId: '', rewardedZoneId: '' };
  for (const [key, re, typeRe] of [['bannerZoneId', /بنر|banner/i, /بنر|banner/i], ['nativeZoneId', /نیتیو|native|بازنشده|بینابینی/i, /نیتیو|native/i], ['rewardedZoneId', /جایزه|rewarded|ویدیو/i, /جایزه|rewarded/i]]) {
    try {
      if (!(await clickFirstText(page, /زون.{0,10}جدید|افزودن زون|ایجاد زون|New Zone/i))) break;
      await page.waitForTimeout(1800);
      await fillByHints(page, [[/نام|title|name/i, `${payload.appName} ${key}`], [/نام|title|name/i, `${payload.appName} ${key}`]]);
      await selectOptions(page, [typeRe]);
      const save = page.getByRole('button', { name: /ثبت|ایجاد|ذخیره|ساخت|Create|Save/ }).last();
      if (await save.isVisible().catch(() => false)) { await save.click().catch(() => {}); await page.waitForTimeout(2200); }
      const t = await page.locator('body').innerText().catch(() => '');
      const zids = Array.from(new Set(t.match(UUID_RE) || [])).filter(id => !ids.includes(id));
      if (zids.length) { zones[key] = zids[zids.length - 1]; ids.push(...zids); }
    } catch { /* continue */ }
  }
  const appKey = ids.find(id => !Object.values(zones).includes(id)) || '';
  const answers = { ...(appKey ? { appKey } : {}), ...Object.fromEntries(Object.entries(zones).filter(([, v]) => v)) };
  if (!Object.keys(answers).length) {
    return { ok: false, stage: 'tapsell:extract', message: `برنامه در پنل تپسل ساخته/باز شد اما کلید یا شناسهٔ زونی پیدا نشد. متن صفحه: ${clean(text, 260)}`, log };
  }
  return { ok: true, answers, stage: 'tapsell:extracted', message: `تپسل: ${Object.keys(answers).map(k => `${k}=${answers[k]}`).join(' , ')}`.slice(0, 500), log };
}

async function handleMyketBilling(page, payload) {
  stage('myket:open');
  await page.goto(`https://developer.myket.ir/fa/application/${payload.packageName}/app-summary`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3500);
  let body = await page.locator('body').innerText().catch(() => '');
  if (/ورود \| ثبت.?نام|رمز عبور/.test(body) && await visible(page, 'input[type="password"]')) {
    if (!payload.username || !payload.password) return { ok: false, needsLogin: true, stage: 'myket:login', message: 'ورود پنل مایکت لازم است؛ نام کاربری/رمز پنل را در پرسشنامه بده.', log };
    await tryLogin(page, payload.username, payload.password);
    await page.waitForTimeout(3500);
    body = await page.locator('body').innerText().catch(() => '');
  }
  const answers = {};
  let keyMatch = body.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
  if (!keyMatch) {
    for (const re of [/درآمد|مالی/, /پرداخت درون.?برنامه|خرید درون.?برنامه|محصولات|billing|IAP/i, /محصولات/, /تنظیمات برنامه/]) {
      if (await clickFirstText(page, re)) {
        await page.waitForTimeout(2800);
        body = await page.locator('body').innerText().catch(() => '');
        keyMatch = body.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
        if (keyMatch) break;
      }
    }
    if (!keyMatch) {
      // look in links/buttons for a billing/RSA section
      const links = page.locator('a, button, [role="tab"]');
      const n = Math.min(await links.count(), 120);
      for (let i = 0; i < n; i++) {
        const label = clean(await links.nth(i).innerText().catch(() => ''), 80);
        if (!/پرداخت|درون|محصول|درآمد|billing|rsa/i.test(label)) continue;
        await links.nth(i).click().catch(() => {});
        await page.waitForTimeout(2200);
        body = await page.locator('body').innerText().catch(() => '');
        keyMatch = body.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
        if (keyMatch) break;
      }
    }
  }
  if (keyMatch) answers.billingPublicKey = keyMatch[0];
  // Try creating default products if a product form is available.
  const products = [];
  try {
    if (await clickFirstText(page, /افزودن محصول|محصول جدید|ایجاد محصول|Add Product/i)) {
      await page.waitForTimeout(1800);
      await fillByHints(page, [
        [/sku|شناسه|کد محصول/i, 'premium_unlock'],
        [/نام|عنوان|title/i, 'نسخهٔ کامل'],
        [/قیمت|price/i, '50000'],
      ]);
      const save = page.getByRole('button', { name: /ثبت|ذخیره|ایجاد|افزودن|Save|Create/ }).last();
      if (await save.isVisible().catch(() => false)) { await save.click().catch(() => {}); await page.waitForTimeout(2200); products.push({ skuId: 'premium_unlock', farsiTitle: 'نسخهٔ کامل', price: 50000 }); }
    }
  } catch { /* optional */ }
  if (products.length) answers.productsJson = JSON.stringify(products);
  if (!answers.billingPublicKey && !answers.productsJson) {
    return { ok: false, stage: 'myket:extract', message: `کلید عمومی RSA یا بخش پرداخت درون‌برنامه‌ای در صفحهٔ اپ پیدا نشد. متن صفحه: ${clean(body, 240)}`, log };
  }
  return { ok: true, answers, stage: 'myket:extracted', message: `مایکت: ${Object.keys(answers).join(' , ')} دریافت شد`, log };
}


function compressTapsellLogo(iconPath, pkg) {
  if (!iconPath || !fs.existsSync(iconPath)) return '';
  const out = path.join(OC_TMP, `tapsell-logo-${String(pkg).replace(/[^a-z0-9.]/gi, '_')}.png`);
  try {
    if (fs.statSync(iconPath).size <= 48000) return iconPath;
  } catch { return ''; }
  for (const px of [220, 180, 144, 112, 96, 72]) {
    try {
      execFileSync('python3', ['-c', `
from PIL import Image
import sys
im=Image.open(sys.argv[1]).convert('RGBA')
im.thumbnail((int(sys.argv[3]), int(sys.argv[3])), Image.LANCZOS)
bg=Image.new('RGBA', im.size, (0,0,0,0))
bg.alpha_composite(im)
bg.save(sys.argv[2], 'PNG', optimize=True)
`, iconPath, out, String(px)], { timeout: 20_000 });
      if (fs.existsSync(out) && fs.statSync(out).size <= 50000) return out;
    } catch { /* try smaller */ }
  }
  return fs.existsSync(out) ? out : iconPath;
}

async function handleTapsellAuto(payload) {
  stage('tapsell:session');
  const { chromium } = loadPlaywright();
  const executablePath = process.env.KEY_AGENT_CHROMIUM || ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(f => fs.existsSync(f));
  const statePath = process.env.APPFACTORY_TAPSELL_STATE || path.join(OC_TMP, 'tapsell-state.json');
  const profileDir = process.env.APPFACTORY_TAPSELL_PROFILE || path.join(OC_TMP, 'tapsell-agent-me');
  let browser = null; let ctx = null; let token = '';
  try {
    if (fs.existsSync(statePath)) {
      browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
      ctx = await browser.newContext({ storageState: statePath, viewport: { width: 1366, height: 950 }, locale: 'fa-IR' });
    } else {
      fs.mkdirSync(profileDir, { recursive: true });
      ctx = await chromium.launchPersistentContext(profileDir, { headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1366, height: 950 }, locale: 'fa-IR' });
    }
    const page = ctx.pages()[0] || await ctx.newPage();
    let latestAuth = '';
    page.on('request', r => {
      if (r.url().includes('panel-api-mediation.tapsell.ir')) {
        const h = r.headers();
        if (h['authorization'] && /^Bearer /.test(h['authorization'])) latestAuth = h['authorization'];
      }
    });
    page.on('response', r => {
      if (r.url().includes('panel-api-mediation.tapsell.ir') && r.status() === 200) {
        const h = r.request().headers();
        if (h['authorization'] && /^Bearer /.test(h['authorization'])) token = h['authorization'];
      }
    });
    await page.goto('https://app.tapsell.ir/apps', { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => null);
    const deadline = Date.now() + 30_000;
    while (!token && Date.now() < deadline) await page.waitForTimeout(400);
    if (!token && latestAuth) {
      // Verify the fallback token actually authorizes a panel API call before using it.
      try {
        const nowMs = Date.now();
        const probe = await fetch(`https://panel-api-mediation.tapsell.ir/user/api/v2/app?startDate=${encodeURIComponent(new Date(nowMs - 86400_000).toISOString())}&endDate=${encodeURIComponent(new Date(nowMs + 86400_000).toISOString())}&page=0&size=1`, { headers: { authorization: latestAuth, accept: 'application/json', origin: 'https://app.tapsell.ir', referer: 'https://app.tapsell.ir/apps' } });
        if (probe.status === 200) token = latestAuth;
      } catch { /* ignore */ }
    }
    if (token) await page.waitForTimeout(1200);
    if (!token) {
      return { ok: false, needsLogin: true, stage: 'tapsell:login', message: `نشست پنل تپسل منقضی شده است. لطفاً یک‌بار در پروفایل ${OC_TMP}/tapsell-agent-me وارد شوید (کپچا را خودتان بکشید) یا state را به‌روزرسانی کنید؛ از آن به بعد عامل خودکار لاگین می‌ماند.`, log };
    }
    stage('tapsell:token-captured');
    // Persist refreshed session state so future runs stay logged in without captcha.
    try {
      await ctx.storageState({ path: statePath });
      fs.chmodSync(statePath, 0o600);
    } catch { /* optional */ }
  } catch (err) {
    return { ok: false, stage: 'tapsell:session', message: `خطای نشست تپسل: ${String(err?.message || err).slice(0, 200)}`, log };
  } finally {
    await ctx?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
  const BASE_API = 'https://panel-api-mediation.tapsell.ir';
  const headers = {
    authorization: token,
    accept: 'application/json, text/plain, */*',
    origin: 'https://app.tapsell.ir',
    referer: 'https://app.tapsell.ir/apps',
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  };
  async function api(pathname, opts = {}) {
    const h = { ...headers, ...(opts.headers || {}) };
    if (opts.json !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(BASE_API + pathname, { method: opts.method || 'GET', headers: h, body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, text };
  }
  const pkg = String(payload.packageName || '').trim();
  try {
    stage('tapsell:list');
    const now = new Date();
    const start = new Date(now.getTime() - 14 * 86400_000).toISOString();
    const end = new Date(now.getTime() + 2 * 86400_000).toISOString();
    const list = await api(`/user/api/v2/app?startDate=${encodeURIComponent(start)}&endDate=${encodeURIComponent(end)}&page=0&size=100`);
    if (list.status !== 200) return { ok: false, stage: 'tapsell:list', message: `دریافت لیست اپ‌های تپسل ناموفق بود (${list.status}): ${clean(list.text, 180)}`, log };
    const apps = Array.isArray(list.json?.content) ? list.json.content : (Array.isArray(list.json) ? list.json : []);
    let appId = '';
    for (const item of apps) {
      const info = item?.info || item;
      if (String(info?.packageName || '').toLowerCase() === pkg.toLowerCase()) { appId = String(info.id || info.appId || ''); break; }
    }
    if (!appId) {
      stage('tapsell:create-app');
      const iconPath = compressTapsellLogo(payload.iconPath, pkg);
      let logoUrl = '';
      if (iconPath && fs.existsSync(iconPath)) {
        const buf = fs.readFileSync(iconPath);
        const form = new FormData();
        form.append('file', new Blob([buf], { type: 'image/png' }), `${pkg}.png`);
        form.append('category', 'APP_LOGO');
        const up = await fetch('https://webapi-v2.tapsell.ir/web/user/file/', { method: 'POST', headers: { authorization: token, origin: 'https://app.tapsell.ir', referer: 'https://app.tapsell.ir/apps/new', accept: 'application/json' }, body: form });
        const upText = await up.text();
        let upJson = null; try { upJson = JSON.parse(upText); } catch { /* ignore */ }
        if (up.status !== 200 || !upJson?.url) return { ok: false, stage: 'tapsell:logo', message: `آپلود لوگو در تپسل ناموفق بود (${up.status}): ${clean(upText, 160)}`, log };
        logoUrl = upJson.url;
      } else {
        return { ok: false, stage: 'tapsell:logo', message: 'آیکون اپ برای ثبت در تپسل پیدا نشد', log };
      }
      const created = await api('/user/api/v2/app', { method: 'POST', json: { logoUrl, name: String(payload.appName || pkg).slice(0, 80), packageName: pkg, platform: 'Android', zones: [] } });
      appId = String(created.json?.id || created.json?.appId || created.json?.data?.id || '');
      if (created.status !== 200 || !appId) return { ok: false, stage: 'tapsell:create-app', message: `ساخت اپ در تپسل ناموفق بود (${created.status}): ${clean(created.text, 200)}`, log };
    }
    stage('tapsell:zones', { appId });
    let detail = await api(`/user/api/v2/app/${appId}`);
    if (detail.status !== 200) return { ok: false, stage: 'tapsell:detail', message: `جزئیات اپ تپسل دریافت نشد (${detail.status})`, log };
    const d = detail.json || {};
    if (!Array.isArray(d.zones) || d.zones.length === 0) {
      const zonesBody = { appId, zones: [
        { name: 'بنر استاندارد', mediaTypes: ['BANNER'], type: 'BANNER' },
        { name: 'بنر همسان', mediaTypes: ['BANNER'], type: 'NATIVE' },
        { name: 'ویدیو جایزه‌ای', mediaTypes: ['VIDEO'], type: 'REWARDED' },
      ] };
      const zr = await api('/user/api/v2/zone', { method: 'POST', json: zonesBody });
      if (zr.status !== 200 && zr.status !== 201) return { ok: false, stage: 'tapsell:zones', message: `ساخت تبلیغ‌گاه‌های تپسل ناموفق بود (${zr.status}): ${clean(zr.text, 180)}`, log };
      detail = await api(`/user/api/v2/app/${appId}`);
    }
    const info = detail.json || {};
    const appKey = String(info.secretKey || info.appKey || info.secret || '');
    if (!appKey) return { ok: false, stage: 'tapsell:key', message: 'کلید اپ (secretKey) در پاسخ تپسل پیدا نشد', log };
    const zones = Array.isArray(info.zones) ? info.zones : [];
    const pick = (types, names) => zones.find(z => types.some(t => String(z.type || z.zoneType || '').toUpperCase().includes(t)) || names.some(n => n.test(String(z.name || ''))));
    const banner = pick(['STANDARD_BANNER', 'BANNER'], [/بنر استاندارد|standard/i]);
    const native = pick(['NATIVE_BANNER', 'NATIVE'], [/همسان|native/i]);
    const rewarded = pick(['REWARDED_VIDEO', 'REWARDED', 'VIDEO'], [/جایزه|rewarded/i]);
    // fallback by order if types differ
    const bannerZone = banner || zones[0];
    const nativeZone = native || zones[1];
    const rewardedZone = rewarded || zones[2];
    const answers = {
      appKey,
      ...(bannerZone?.id ? { bannerZoneId: String(bannerZone.id) } : {}),
      ...(nativeZone?.id ? { nativeZoneId: String(nativeZone.id) } : {}),
      ...(rewardedZone?.id ? { rewardedZoneId: String(rewardedZone.id) } : {}),
    };
    return { ok: true, answers, stage: 'tapsell:extracted', message: `تپسل: اپ با ${zones.length} تبلیغ‌گاه آماده است (appId=${appId}).`, log };
  } catch (err) {
    return { ok: false, stage: 'tapsell:error', message: String(err?.message || err).slice(0, 400), log };
  }
}

async function main() {
  const payload = JSON.parse((await readStdin()) || '{}');
  if (payload.provider === 'tapsell') {
    return await handleTapsellAuto(payload);
  }
  const playwright = loadPlaywright();
  const ctx = await launch(playwright, payload.profileDir || path.join(OC_TMP, 'key-agent-profile'));
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    const result = payload.provider === 'tapsell'
      ? await handleTapsell(page, payload)
      : payload.provider === 'myket_billing'
        ? await handleMyketBilling(page, payload)
        : { ok: false, stage: 'unsupported', message: `پروایدر ${payload.provider} توسط عامل وب پشتیبانی نمی‌شود` };
    return result;
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().then(result => {
  process.stdout.write(JSON.stringify(result));
  process.exit(result.ok ? 0 : 2);
}).catch(err => {
  process.stdout.write(JSON.stringify({ ok: false, stage: 'error', message: String(err?.message || err).slice(0, 600), log }));
  process.exit(1);
});
