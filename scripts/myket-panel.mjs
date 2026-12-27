#!/usr/bin/env node
/**
 * Myket developer-panel deploy agent (runs on the host where Chromium + Playwright live).
 * Called by scripts/build-runner.mjs POST /myket/deploy with a JSON payload on stdin.
 * Never logs credentials. Returns one JSON object on stdout.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const OC_TMP = process.env.APPFACTORY_TMP_DIR || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : '/tmp/opencode');
function loadPlaywright() {
  try { return require('playwright'); } catch { /* try global */ }
  const roots = [process.env.NODE_PATH, '/usr/lib/node_modules', '/usr/local/lib/node_modules', path.join(os.homedir(), '.npm-global', 'lib', 'node_modules')].filter(Boolean);
  for (const root of roots) {
    for (const item of String(root).split(path.delimiter)) {
      try { return require(path.join(item, 'playwright')); } catch { /* next */ }
    }
  }
  throw new Error('playwright module not found on host runner');
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { raw += chunk; });
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', reject);
  });
}

const stageLog = [];
const panelUpload = { map: new Map(), queue: [] };
function queueFiles(paths) {
  panelUpload.queue = (paths || []).filter(Boolean).map(file => { try { return { file, buffer: fs.readFileSync(file) }; } catch { return null; } }).filter(Boolean);
}
function stage(name, extra = {}) {
  stageLog.push(name);
  try { fs.appendFileSync(path.join(OC_TMP, 'myket-panel-debug.log'), JSON.stringify({ ts: new Date().toISOString(), stage: name, ...extra }) + '\n'); } catch {}
  process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), stage: name, ...extra }) + '\n');
}

function cleanText(value, max = 1800) {
  return String(value || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

function latinName(payload) {
  const pkg = String(payload.packageName || '').split('.').pop() || 'appfactory';
  return String(payload.appNameLatin || pkg).replace(/[^A-Za-z0-9 ]/g, ' ').trim().slice(0, 40) || 'AppFactory App';
}

const CATEGORY_MAP = {
  travel: /سفر|گردش|مسافرت/,
  finance: /مالی|بانک|حسابداری|اقتصاد/,
  health: /سلامت|پزشکی|تندرستی|ورزش/,
  education: /آموزش|تحصیل|کتاب/,
  productivity: /بهره|کار|اداری|ابزار/,
  lifestyle: /سبک زندگی|زندگی|خانه/,
  food: /غذا|آشپزی|نوشیدنی/,
  entertainment: /سرگرمی|فیلم|موسیقی/,
  social: /اجتماعی|ارتباط/,
  game: /بازی/,
  utility: /ابزار/,
  other: /ابزار/,
};

async function isLoggedIn(page) {
  const body = await page.locator('body').innerText().catch(() => '');
  if (/ورود \| ثبت.?نام/.test(body) && /ایمیل/.test(body)) return false;
  if (await page.locator('#ghostFileInput').count()) return true;
  if (/داشبورد|برنامه.?ها|applications/.test(page.url())) return /پنل توسعه.?دهندگان مایکت/.test(body) && !/رمز عبور/.test(body);
  return /داشبورد/.test(body) && !/رمز عبور/.test(body);
}

async function login(page, payload) {
  stage('login:start');
  await page.goto(new URL('/fa/', payload.baseUrl || 'https://developer.myket.ir').toString(), { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.waitForTimeout(3500);
  if (await isLoggedIn(page)) { stage('login:already'); return { ok: true }; }
  const email = page.locator('input[type="email"], input[formcontrolname="email"], input[formcontrolname="identifier"], input').first();
  if (!(await email.count())) return { ok: false, message: 'ورودی ایمیل پنل مایکت پیدا نشد' };
  await email.fill(String(payload.username || ''));
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /ادامه|ورود/ }).first().click().catch(() => {});
  await page.waitForTimeout(3200);
  const pwd = page.locator('input[type="password"]');
  if (!(await pwd.count())) {
    const body = cleanText(await page.locator('body').innerText().catch(() => ''), 400);
    if (/کد|تایید|تأیید|OTP|پیامک/.test(body)) return { ok: false, needsOtp: true, message: 'پنل مایکت کد تأیید (OTP) می‌خواهد؛ لطفاً از مرورگر پنل وارد شوید.' };
    return { ok: false, message: `ورود پنل مایکت ناموفق بود: ${body.slice(0, 200)}` };
  }
  await pwd.first().fill(String(payload.password || ''));
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /ادامه|ورود/ }).first().click().catch(() => {});
  await page.waitForTimeout(5000);
  const body = await page.locator('body').innerText().catch(() => '');
  if (/کد تایید|کد تأیید|رمز یکبار|OTP|ارسال کد/.test(body) && !/داشبورد/.test(body)) {
    return { ok: false, needsOtp: true, message: 'پنل مایکت کد تأیید (OTP) خواست؛ برای ادامه، ورود را در مرورگر همین پروفایل کامل کنید.' };
  }
  if (!(await isLoggedIn(page)) && /رمز عبور/.test(body)) {
    return { ok: false, message: 'ورود به پنل مایکت ناموفق بود؛ نام کاربری یا رمز را بررسی کنید.' };
  }
  stage('login:ok');
  return { ok: true };
}

async function fieldContext(locator) {
  return locator.evaluate(el => {
    const attr = name => el.getAttribute(name) || '';
    const label = el.closest('label')?.innerText || el.parentElement?.parentElement?.innerText || '';
    return [attr('formcontrolname'), attr('name'), attr('id'), attr('placeholder'), attr('aria-label'), label.slice(0, 120)].join(' ').toLowerCase();
  }).catch(() => '');
}

async function fillStep(page, payload) {
  const description = cleanText(payload.description, 1700);
  const short = cleanText(payload.tagline || payload.appName, 140);
  const release = `نسخهٔ ${payload.version || '1.0'} — بهبود کیفیت، رفع خطاها و تجربهٔ روان‌تر`;
  const latin = latinName(payload);
  // Myket step 2 has two inputs with name="title" (Persian first, English second).
  try {
    const titles = page.locator('input[name="title"]');
    const tc = await titles.count();
    for (let i = 0; i < Math.min(tc, 2); i++) {
      const t = titles.nth(i);
      if (!(await t.isVisible().catch(() => false))) continue;
      if (!(await t.inputValue().catch(() => '')).trim()) {
        await t.fill(i === 0 ? String(payload.appName || '') : latin).catch(() => {});
        await page.waitForTimeout(120);
      }
    }
    // Description editors (textarea, contenteditable, or name=description)
    const candidates = page.locator('textarea, [contenteditable="true"], input[name="description"], input[name="descriptionFa"]');
    const cc = Math.min(await candidates.count(), 8);
    for (let i = 0; i < cc; i++) {
      const el = candidates.nth(i);
      if ((await el.evaluate(e => Boolean(e.offsetWidth || e.offsetHeight)).catch(() => false)) === false) continue;
      const tag = await el.evaluate(e => e.tagName.toLowerCase()).catch(() => '');
      if (tag === 'input' || tag === 'textarea') {
        if (!(await el.inputValue().catch(() => '')).trim()) await el.fill(description).catch(() => {});
      } else {
        await el.click().catch(() => {});
        await page.keyboard.type(description).catch(() => {});
      }
      await page.waitForTimeout(150);
    }
  } catch { /* fall through to generic */ }
  // Category dropdown on Myket step 2
  try {
    const cat = page.locator('mat-select[name="selectCategory"], mat-select[formcontrolname="category"]').first();
    if (await cat.count() && await cat.isVisible().catch(() => false)) {
      const chosen = cleanText(await cat.innerText().catch(() => ''), 60);
      if (!chosen) {
        await cat.click().catch(() => {});
        await page.waitForTimeout(500);
        const opts = page.locator('mat-option');
        const n = Math.min(await opts.count(), 40);
        const categoryRe = CATEGORY_MAP[String(payload.category || 'utility').toLowerCase()] || CATEGORY_MAP.utility;
        let idx = 0;
        for (let j = 0; j < n; j++) {
          const label = cleanText(await opts.nth(j).innerText().catch(() => ''), 80);
          if (label && categoryRe.test(label)) { idx = j; break; }
        }
        if (n > 0) await opts.nth(idx).click().catch(() => {});
        await page.waitForTimeout(300);
      }
    }
  } catch { /* optional */ }
  const inputs = page.locator('input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea');
  const count = Math.min(await inputs.count(), 40);
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const type = (await el.getAttribute('type').catch(() => '')) || '';
    if (/password|otp|code/i.test(type)) continue;
    const current = (await el.inputValue().catch(() => '')).trim();
    if (current) continue;
    const ctx = await fieldContext(el);
    let value = '';
    if (/whatsnew|release.?note|changelog|تغییرات|نسخه.?جدید/.test(ctx)) value = release;
    else if (/short.?desc|summary|tagline|کوتاه|خلاصه/.test(ctx)) value = short;
    else if (/description|desc|full|توضیح|معرفی|درباره/.test(ctx)) value = description;
    else if (/package|application.?id|شناسه.?بسته|نام.?پکیج/.test(ctx)) value = payload.packageName || '';
    else if (/version.?name|version|نسخه/.test(ctx)) value = String(payload.version || '1.0');
    else if (/en.?name|english|name.?en|لاتین|انگلیسی/.test(ctx)) value = latinName(payload);
    else if (/title|app.?name|name|نام.?برنامه|نام فارسی|نام اپ/.test(ctx) && !/developer|publisher|سازنده|ناشر/.test(ctx)) value = payload.appName || '';
    else if (/developer|publisher|سازنده|ناشر|شرکت/.test(ctx)) value = 'AppFactory';
    else if (/email|mail|ایمیل/.test(ctx)) value = payload.username || '';
    else if (/price|قیمت/.test(ctx) && type === 'number') value = '0';
    if (value) {
      await el.fill(value).catch(() => {});
      await page.waitForTimeout(120);
    }
  }
  // Mat-select dropdowns: pick category where recognisable, otherwise first real option.
  const selects = page.locator('mat-select');
  const sCount = Math.min(await selects.count(), 12);
  const categoryRe = CATEGORY_MAP[String(payload.category || 'utility').toLowerCase()] || CATEGORY_MAP.utility;
  for (let i = 0; i < sCount; i++) {
    const select = selects.nth(i);
    if (!(await select.isVisible().catch(() => false))) continue;
    const text = (await select.innerText().catch(() => '')).trim();
    if (text && !/^انتخاب|^$/.test(text)) continue;
    const ctx = await select.evaluate(el => [el.getAttribute('formcontrolname') || '', el.getAttribute('placeholder') || '', el.closest('mat-form-field')?.innerText || ''].join(' ').toLowerCase()).catch(() => '');
    await select.click().catch(() => {});
    await page.waitForTimeout(450);
    const options = page.locator('mat-option');
    const optionsCount = Math.min(await options.count(), 80);
    if (!optionsCount) { await page.keyboard.press('Escape').catch(() => {}); continue; }
    let chosen = -1;
    if (/دسته|category|نوع/.test(ctx)) {
      for (let j = 0; j < optionsCount; j++) {
        const label = (await options.nth(j).innerText().catch(() => '')).trim();
        if (categoryRe.test(label)) { chosen = j; break; }
      }
    }
    if (chosen < 0) chosen = 0;
    await options.nth(chosen).click().catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function uploadImages(page, payload) {
  const inputs = page.locator('input[type="file"]');
  const count = await inputs.count();
  const shots = (payload.screenshots || []).filter(file => file && fs.existsSync(file)).slice(0, 8);
  const icon = payload.iconPath && fs.existsSync(payload.iconPath) ? payload.iconPath : '';
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false))) { /* hidden input is fine for setInputFiles */ }
    const id = await el.getAttribute('id').catch(() => '');
    if (id === 'ghostFileInput') continue;
    const multiple = await el.evaluate(e => Boolean(e.multiple)).catch(() => false);
    const accept = (await el.getAttribute('accept').catch(() => '')) || '';
    const ctx = await el.evaluate(e => [e.getAttribute('formcontrolname') || '', e.getAttribute('name') || '', e.closest('mat-form-field,section,div')?.innerText?.slice(0, 160) || ''].join(' ').toLowerCase()).catch(() => '');
    if (multiple || /اسکرین|screenshot|تصویر|گالری|media|video/.test(ctx) || (shots.length && !/icon|آیکون|logo/.test(ctx) && !icon)) {
      if (shots.length) {
        queueFiles(shots);
      await el.setInputFiles(shots).catch(() => {});
        await page.waitForTimeout(1800);
        break; // one multi-file input covers screenshots
      }
    } else if (/icon|آیکون|logo|نماد/.test(ctx)) {
      if (icon) { await el.setInputFiles(icon).catch(() => {}); await page.waitForTimeout(1200); }
    } else if (icon && accept.includes('image')) {
      await el.setInputFiles(icon).catch(() => {});
      await page.waitForTimeout(1200);
    }
  }
  // Some media steps use a dropzone button that opens a file chooser; handle remaining screenshots via hidden input if present.
  if (shots.length) {
    const remaining = page.locator('input[type="file"]:not(#ghostFileInput)');
    const rc = await remaining.count();
    if (rc === 1) {
      const multiple = await remaining.first().evaluate(e => Boolean(e.multiple)).catch(() => false);
      if (multiple) {
        const current = await remaining.first().evaluate(e => e.files?.length || 0).catch(() => 0);
        if (!current) { await remaining.first().setInputFiles(shots).catch(() => {}); await page.waitForTimeout(1500); }
      }
    }
  }
}

async function clickNext(page) {
  // Use visible role-based buttons in priority order (more reliable than raw index clicks).
  const candidates = [
    { re: /^ذخیره و ادامه$/, label: 'ذخیره و ادامه' },
    { re: /^ادامه$/, label: 'ادامه' },
    { re: /ذخیره و ادامه/, label: 'ذخیره و ادامه' },
    { re: /ارسال برای بررسی|ارسال برای انتشار|ثبت نهایی|ثبت و ارسال|ارسال به مایکت|تأیید نهایی|تایید نهایی/, label: 'submit' },
    { re: /^ادامه|ادامه$/, label: 'ادامه' },
    { re: /^ثبت$|^ذخیره$/, label: 'ذخیره' },
  ];
  for (const item of candidates) {
    const loc = page.getByRole('button', { name: item.re });
    const n = await loc.count();
    for (let i = n - 1; i >= 0; i--) {
      const b = loc.nth(i);
      if (!(await b.isVisible().catch(() => false))) continue;
      if (await b.isDisabled().catch(() => false)) continue;
      const text = cleanText(await b.innerText().catch(() => ''), 60) || item.label;
      await b.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(150);
      await b.click({ timeout: 6000 }).catch(async () => b.click({ force: true }).catch(() => {}));
      return text;
    }
  }
  return false;
}


async function draftExists(page, base, packageName) {
  try {
    await page.goto(`${base}/fa/application/${packageName}/app-summary`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2600);
    const body = await page.locator('body').innerText().catch(() => '');
    if (/پیدا نشد|not found|۴۰۴|404|خطای/i.test(body) && !/پیش‌نویس|در یک نگاه|اطلاعات پایه/.test(body)) return false;
    return body.includes(packageName) && /پیش‌نویس|در یک نگاه|اطلاعات پایه|ارسال برای بررسی/.test(body);
  } catch { return false; }
}

async function pickCategory(page, category) {
  try {
    const cat = page.locator('mat-select[name="selectCategory"], mat-select[formcontrolname="category"]').first();
    if (!(await cat.count()) || !(await cat.isVisible().catch(() => false))) return;
    if (cleanText(await cat.innerText().catch(() => ''), 40)) return;
    await cat.click().catch(() => {});
    await page.waitForTimeout(600);
    const opts = page.locator('mat-option');
    const n = Math.min(await opts.count(), 60);
    const categoryRe = CATEGORY_MAP[String(category || 'utility').toLowerCase()] || CATEGORY_MAP.utility;
    let idx = 0;
    for (let j = 0; j < n; j++) {
      const label = cleanText(await opts.nth(j).innerText().catch(() => ''), 80);
      if (label && categoryRe.test(label)) { idx = j; break; }
    }
    if (n > 0) await opts.nth(idx).click().catch(() => {});
    await page.waitForTimeout(300);
  } catch { /* optional */ }
}

async function fillBasicInfo(page, payload, base) {
  await page.goto(`${base}/fa/application/${payload.packageName}/app-basic-info`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3200);
  if (payload.iconPath && fs.existsSync(payload.iconPath)) {
    const file = page.locator('input[type="file"]').first();
    if (await file.count()) {
      queueFiles([payload.iconPath]);
      await file.setInputFiles(payload.iconPath).catch(() => {});
      await page.waitForTimeout(3000);
    }
  }
  // Category dropdown
  try {
    const cat = page.locator('mat-select[name="selectCategory"], mat-select[formcontrolname="category"]').first();
    if (await cat.count() && await cat.isVisible().catch(() => false)) {
      await cat.click().catch(() => {});
      await page.waitForTimeout(900);
      const opts = page.locator('mat-option');
      const n = Math.min(await opts.count(), 80);
      const categoryRe = CATEGORY_MAP[String(payload.category || 'utility').toLowerCase()] || CATEGORY_MAP.utility;
      let pick = 0;
      for (let j = 0; j < n; j++) {
        const label = cleanText(await opts.nth(j).innerText().catch(() => ''), 80);
        if (label && categoryRe.test(label)) { pick = j; break; }
      }
      if (n > 0) await opts.nth(pick).click().catch(() => {});
      await page.waitForTimeout(400);
    }
  } catch { /* optional */ }
  try {
    const titles = page.locator('input[name="title"]');
    const tc = await titles.count();
    for (let i = 0; i < Math.min(tc, 2); i++) {
      const t = titles.nth(i);
      if (!(await t.inputValue().catch(() => '')).trim()) await t.fill(i === 0 ? String(payload.appName || '') : latinName(payload)).catch(() => {});
    }
  } catch { /* ignore */ }
  const description = cleanText(payload.description, 1700);
  try {
    const editor = page.locator('.ql-editor, [contenteditable="true"], textarea').first();
    if (await editor.count() && await editor.isVisible().catch(() => false)) {
      await editor.click().catch(() => {});
      await page.waitForTimeout(200);
      const tag = await editor.evaluate(e => e.tagName.toLowerCase()).catch(() => '');
      if (tag === 'textarea') await editor.fill(description).catch(() => {});
      else await page.keyboard.insertText(description).catch(() => {});
      await page.waitForTimeout(300);
    }
  } catch { /* ignore */ }
  try {
    const emailInput = page.locator('input[formcontrolname="emailAddr"], input[name="email"]').first();
    if (await emailInput.count() && !(await emailInput.inputValue().catch(() => '')).trim() && payload.username) await emailInput.fill(String(payload.username)).catch(() => {});
  } catch { /* optional */ }
  await page.waitForTimeout(500);
  const save = page.getByRole('button', { name: /ذخیره پیش.?نویس|ذخیره و ادامه/ }).last();
  if (await save.isVisible().catch(() => false) && !(await save.isDisabled().catch(() => false))) {
    await save.click().catch(() => {});
    await page.waitForTimeout(3200);
  }
  const errors = await page.locator('mat-error, .mat-mdc-form-field-error, .invalid-feedback, .alert-danger').allInnerTexts().catch(() => []);
  const cleanErrors = errors.map(x => cleanText(x, 120)).filter(Boolean);
  return { errors: cleanErrors.join(' | ') };
}

async function handleExistingApp(page, payload, base) {
  stage('existing:basic-info');
  const basic = await fillBasicInfo(page, payload, base);
  if (basic.errors) stage('basic-info:warning', { msg: basic.errors.slice(0, 120) });
  stage('existing:screenshots');
  await page.goto(`${base}/fa/application/${payload.packageName}/app-resources`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(2600);
  const shots = (payload.screenshots || []).filter(f => f && fs.existsSync(f)).slice(0, 8);
  if (shots.length) {
    // Resources page has two file inputs (video first, images second) both named ghostFileInput.
    const inputs = page.locator('input[type="file"]');
    const count = await inputs.count();
    // Try the last input first (images uploader), then any other if needed.
    const order = [];
    for (let i = count - 1; i >= 0; i--) order.push(i);
    for (const i of order) {
      const el = inputs.nth(i);
      queueFiles(shots);
      await el.setInputFiles(shots).catch(() => {});
      await page.waitForTimeout(4000);
      const imgs = await page.locator('img[src*="upload"], img[src*="media"], img[src*="image"], .image-item, .uploaded-image').count().catch(() => 0);
      if (imgs > 0 || i === 0) break;
    }
    const saveShots = page.getByRole('button', { name: /ذخیره پیش.?نویس|ذخیره|ثبت/ }).last();
    if (await saveShots.isVisible().catch(() => false) && !(await saveShots.isDisabled().catch(() => false))) {
      await saveShots.click().catch(() => {});
      await page.waitForTimeout(3000);
    }
  }
  stage('existing:submit');
  await page.goto(`${base}/fa/application/${payload.packageName}/app-summary`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(2800);
  let summary = await page.locator('body').innerText().catch(() => '');
  if (/ارسال شده جهت بررسی/.test(summary)) {
    return { ok: true, published: false, inReview: true, stage: 'ارسال برای بررسی', message: 'برنامه در مایکت در صف بررسی است.', appUrl: page.url(), log: stageLog };
  }
  const submit = page.getByRole('button', { name: /ارسال برای بررسی/ }).last();
  if (!(await submit.isVisible().catch(() => false)) || await submit.isDisabled().catch(() => false)) {
    return { ok: false, stage: 'existing:incomplete', message: `اطلاعات برنامه هنوز کامل نیست: ${cleanText(summary.slice(summary.indexOf('اطلاعات برنامه شما'), summary.indexOf('اطلاعات برنامه شما') + 380), 360)}`, log: stageLog };
  }
  if (!payload.autoSubmit) {
    return { ok: true, published: false, inReview: false, stage: 'ذخیره پیش‌نویس', message: 'اطلاعات ذخیره شد؛ ارسال خودکار خاموش است.', appUrl: page.url(), log: stageLog };
  }
  await submit.click().catch(() => {});
  await page.waitForTimeout(1800);
  const confirm = page.getByRole('button', { name: /بله|تایید|تأیید|ارسال|ذخیره/ }).last();
  if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => {});
  await page.waitForTimeout(4500);
  summary = await page.locator('body').innerText().catch(() => '');
  if (/ارسال شده جهت بررسی|با موفقیت ارسال|ارسال برای بررسی انجام/.test(summary) || /ارسال شدهجهت بررسی/.test(summary)) {
    const keyMatch = summary.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
    return { ok: true, published: false, inReview: true, stage: 'ارسال برای بررسی', message: 'برنامه برای بررسی در مایکت ارسال شد.', appUrl: page.url(), ...(keyMatch ? { billingPublicKey: keyMatch[0] } : {}), log: stageLog };
  }
  return { ok: false, stage: 'existing:submit', message: `ارسال برای بررسی کامل نشد: ${cleanText(summary, 400)}`, log: stageLog };
}

async function main() {
  const raw = await readStdin();
  const payload = JSON.parse(raw || '{}');
  if (!payload.apkPath || !fs.existsSync(payload.apkPath)) throw new Error('فایل APK برای آپلود پیدا نشد');
  if (!payload.username || !payload.password) throw new Error('اعتبارنامهٔ پنل مایکت ارسال نشده است');
  const { chromium } = loadPlaywright();
  const requestedProfile = payload.profileDir || path.join(OC_TMP, 'myket-profile');
  const profileDir = /^\/home\//.test(requestedProfile) ? path.join(OC_TMP, 'myket-profile') : requestedProfile;
  fs.mkdirSync(profileDir, { recursive: true });
  // NOTE: snap-confined Chromium cannot read files under /tmp (size would be 0).
  // Keep the original paths under ~/Desktop/AppFactoryApps so the real APK bytes are attached.
  const executablePath = process.env.MYKET_CHROMIUM || ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(file => fs.existsSync(file));
  async function launchWith(dir) {
    return chromium.launchPersistentContext(dir, {
      headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1360, height: 980 },
    });
  }
  let ctx;
  try {
    ctx = await launchWith(profileDir);
  } catch (launchError) {
    stage('profile:lock-retry', { error: String(launchError?.message || launchError).slice(0, 180) });
    const fallbackDir = path.join(OC_TMP, `myket-profile-run-${Date.now()}`);
    ctx = await launchWith(fallbackDir);
  }
  let page = ctx.pages()[0] || await ctx.newPage();
  // Workaround: snap-Chromium fails streaming TUS PATCH uploads to Myket's raven endpoints.
  // Intercept every raven upload (APK / icon / screenshots): read the real bytes from disk and
  // stream them via Node fetch while letting the browser UI proceed normally.
  panelUpload.map.clear();
  panelUpload.queue = [];
  try {
    await page.route('**/raven/**', async route => {
      const req = route.request();
      const method = req.method();
      if (method !== 'PATCH' && method !== 'POST') return route.continue();
      try {
        if (method === 'POST') {
          const headers = await req.allHeaders();
          const length = Number(headers['upload-length'] || req.headers()['upload-length'] || 0);
          const res = await route.fetch();
          const respHeaders = res.headers() || {};
          const location = respHeaders['location'] || respHeaders['Location'] || '';
          const id = location ? location.split('/').filter(Boolean).pop() : '';
          let picked = length ? panelUpload.queue.find(item => item.buffer.length === length) : null;
          if (!picked) picked = panelUpload.queue[0];
          if (picked && id) {
            panelUpload.map.set(id, picked.buffer);
            panelUpload.queue = panelUpload.queue.filter(item => item !== picked);
          } else if (picked) {
            // fallback register under special key consumed by next PATCH in FIFO order
            panelUpload.map.set('__fifo__' + picked.buffer.length, picked.buffer);
            panelUpload.queue = panelUpload.queue.filter(item => item !== picked);
          }
          await route.fulfill({ response: res });
          return;
        }
        // PATCH
        const headers = await req.allHeaders();
        const id = req.url().split('/').filter(Boolean).pop();
        let fileBuffer = panelUpload.map.get(id);
        if (!fileBuffer) {
          const fifoKey = Array.from(panelUpload.map.keys()).find(key => key.startsWith('__fifo__'));
          if (fifoKey) { fileBuffer = panelUpload.map.get(fifoKey); panelUpload.map.delete(fifoKey); panelUpload.map.set(id, fileBuffer); }
        }
        if (!fileBuffer) fileBuffer = Buffer.alloc(0);
        const offset = Math.max(0, Number(headers['upload-offset'] || 0));
        const chunk = fileBuffer.subarray(Math.min(offset, fileBuffer.length));
        const res = await fetch(req.url(), {
          method: 'PATCH',
          headers: { ...headers, 'content-type': 'application/offset+octet-stream' },
          body: chunk,
        });
        const text = await res.text();
        const outHeaders = {};
        for (const [k, v] of res.headers.entries()) {
          if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(k.toLowerCase())) outHeaders[k] = v;
        }
        const newOffset = res.headers.get('upload-offset');
        if (newOffset) outHeaders['upload-offset'] = newOffset;
        await route.fulfill({ status: res.status, headers: outHeaders, body: text });
      } catch (err) {
        await route.abort();
      }
    });
  } catch (e) { stage('upload:patch-route-failed', { error: String(e?.message || e).slice(0, 160) }); }
  try {
    const loginResult = await login(page, payload);
    if (!loginResult.ok) {
      return { ok: false, needsOtp: Boolean(loginResult.needsOtp), stage: 'login', message: loginResult.message, log: stageLog };
    }
    const base = String(payload.baseUrl || 'https://developer.myket.ir').replace(/\/$/, '');
    if (await draftExists(page, base, payload.packageName)) {
      stage('existing:draft-detected');
      return await handleExistingApp(page, payload, base);
    }
    stage('open:new-application');
    await page.goto(`${base}/fa/applications/new`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(3500);
    if (!(await isLoggedIn(page))) throw new Error('نشست پنل مایکت معتبر نیست؛ دوباره وارد شوید');
    const fileInput = page.locator('#ghostFileInput');
    if (!(await fileInput.count())) throw new Error('ورودی آپلود APK در پنل مایکت پیدا نشد');
    stage('upload:apk');
    queueFiles([payload.apkPath]);
    await fileInput.setInputFiles(payload.apkPath);
    const uploadDeadline = Date.now() + 210_000;
    let uploaded = false;
    while (Date.now() < uploadDeadline) {
      await page.waitForTimeout(2500);
      const body = await page.locator('body').innerText().catch(() => '');
      if (/خطا|نامعتبر|قبلاً ثبت|تکراری|مجاز نیست/.test(body) && /آپلود|apk|فایل/.test(body) && !/در حال/.test(body)) {
        return { ok: false, stage: 'upload', message: cleanText(body, 500), log: stageLog };
      }
      if (/فایل بارگذاری شد/.test(body) && !/در حال برقراری ارتباط|در حال بارگذاری|در حال آپلود/.test(body)) {
        uploaded = true;
        break;
      }
    }
    if (uploaded) {
      // Click immediately (same timing as a real user) so Myket's uploader accepts the file.
      await page.waitForTimeout(150);
      const saveBtn = page.getByRole('button', { name: /ذخیره و ادامه/ }).last();
      if (await saveBtn.isVisible().catch(() => false)) {
        await saveBtn.click({ timeout: 6000 }).catch(() => {});
        await page.waitForTimeout(3000);
        stage('after-apk-save', { fields: await page.locator('input[name="title"]').count().catch(() => -1), url: page.url().slice(0, 70) });
      }
    }
    if (!uploaded) {
      // Fallback: reserve the package id in the Myket panel so the app is queued/registered even if APK upload is blocked.
      stage('reserve:fallback');
      try {
        const reserveLink = page.getByText('رزرو شناسه', { exact: false }).first();
        if (await reserveLink.count()) {
          await reserveLink.click();
          await page.waitForTimeout(900);
          const inputs = page.locator('input:not([type="file"]):not([type="hidden"])');
          const count = await inputs.count();
          for (let i = 0; i < count; i++) {
            const el = inputs.nth(i);
            if (await el.isVisible().catch(() => false)) { await el.fill(payload.packageName); break; }
          }
          await page.waitForTimeout(300);
          const save = page.getByRole('button', { name: /ذخیره و ادامه|ذخیره|ثبت/ }).last();
          if (await save.isVisible().catch(() => false)) await save.click();
          await page.waitForTimeout(3500);
          const body = cleanText(await page.locator('body').innerText().catch(() => ''), 500);
          if (!/خطا|نامعتبر|تکراری/.test(body)) {
            return { ok: true, published: false, inReview: false, reserved: true, stage: 'رزرو شناسه در پنل مایکت', message: `شناسهٔ ${payload.packageName} در پنل مایکت رزرو شد؛ آپلود APK در تلاش بعدی/دستی کامل می‌شود.`, appUrl: page.url(), log: stageLog };
          }
        }
      } catch { /* fall through to error */ }
      return { ok: false, stage: 'upload', message: 'آپلود APK در پنل مایکت در زمان مجاز کامل نشد (شبکه/پنل پاسخ نداد)', log: stageLog };
    }
    const bodyAfterUpload = cleanText(await page.locator('body').innerText().catch(() => ''), 900);
    stage('new:after-upload');
    if (await draftExists(page, base, payload.packageName)) {
      return await handleExistingApp(page, payload, base);
    }
    return { ok: false, stage: 'new:not-created', message: 'شناسهٔ برنامه پس از آپلود APK در پنل مایکت ساخته/یافت نشد.', log: stageLog };
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().then(result => {
  process.stdout.write(JSON.stringify(result));
  process.exit(result.ok ? 0 : 2);
}).catch(err => {
  process.stdout.write(JSON.stringify({ ok: false, stage: 'error', message: String(err?.message || err).slice(0, 800), log: stageLog }));
  process.exit(1);
});
