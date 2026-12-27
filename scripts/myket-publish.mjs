#!/usr/bin/env node
/**
 * Myket panel API publishing agent.
 * Uses Playwright only to establish the logged-in session/cookies, then performs
 * all uploads and panel operations through Node fetch (reliable TUS + Raven images):
 *   APK TUS upload -> app create -> icon/category/title/description -> screenshots
 *   -> can-send -> confirm (submit for review) -> billing public key -> SKUs.
 * Input: JSON payload on stdin. Output: single JSON result on stdout.
 * Never prints credentials, cookies or tokens.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const OC_TMP = process.env.APPFACTORY_TMP_DIR || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : '/tmp/opencode');
function loadPlaywright() {
  try { return require('playwright'); } catch { /* try global */ }
  const roots = [process.env.NODE_PATH, '/usr/lib/node_modules', '/usr/local/lib/node_modules'].filter(Boolean);
  for (const root of String(roots.join(path.delimiter)).split(path.delimiter)) {
    try { return require(path.join(root, 'playwright')); } catch { /* next */ }
  }
  throw new Error('playwright module not found on host runner');
}
const readStdin = () => new Promise((resolve, reject) => {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { raw += chunk; });
  process.stdin.on('end', () => resolve(raw));
  process.stdin.on('error', reject);
});
const log = [];
const stage = (name, extra = {}) => {
  log.push(name);
  try { fs.appendFileSync(path.join(OC_TMP, 'myket-publish-debug.log'), JSON.stringify({ ts: new Date().toISOString(), stage: name, ...extra }) + '\n'); } catch { /* optional */ }
  process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), stage: name, ...extra }) + '\n');
};
const clean = (value, max = 1000) => String(value || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const b64 = value => Buffer.from(String(value), 'utf8').toString('base64');

const CATEGORY_IDS = {
  travel: 6, utility: 14, productivity: 17, finance: 20, lifestyle: 23, education: 24,
  health: 33, entertainment: 11, social: 11, game: 11, food: 23, other: 14,
};
const CATEGORY_RE = {
  travel: /سیر و سفر|سفر|گردشگری|travel/i,
  utility: /ابزارهای کاربردی|ابزار|utility|tools/i,
  productivity: /کسب و کار|بهره|productivity|business/i,
  finance: /امور مالی|مالی|finance/i,
  lifestyle: /سبک زندگی|lifestyle/i,
  education: /آموزشی|آموزش|education/i,
  health: /پزشکی و سلامت|سلامت|medical|health/i,
  entertainment: /سرگرمی|entertainment/i,
  social: /اجتماعی|social/i,
  game: /بازی|game/i,
  food: /غذا|خوراک|food/i,
};
const EN_WORDS = [
  ['نقشه', 'Map'], ['دفتر', 'Journal'], ['سفر', 'Travel'], ['خرج', 'Expense'], ['هزینه', 'Expense'],
  ['واژه', 'Words'], ['یار', 'Helper'], ['بشقاب', 'Plate'], ['بین', 'Vision'], ['کالری', 'Calories'],
  ['غذا', 'Food'], ['دارو', 'Medicine'], ['همراه', 'Companion'], ['سبک', 'Style'], ['ساز', 'Maker'],
  ['سند', 'Document'], ['نویس', 'Writer'], ['گروه', 'Group'], ['قرعه', 'Lottery'], ['یادداشت', 'Notes'],
  ['زمان', 'Time'], ['برنامه', 'Planner'], ['پول', 'Money'], ['خرید', 'Shopping'], ['سلامت', 'Health'],
];

function englishTitle(payload) {
  if (payload.titleEn && /^[A-Za-z0-9 ]{2,50}$/.test(String(payload.titleEn))) return payload.titleEn;
  const name = String(payload.appName || '');
  const words = [];
  for (const [fa, en] of EN_WORDS) if (name.includes(fa) && !words.includes(en)) words.push(en);
  if (words.length >= 2) return words.slice(0, 3).join(' ').slice(0, 48);
  if (words.length === 1) return `${words[0]} App`.slice(0, 48);
  const pkg = String(payload.packageName || 'app').split('.').pop().replace(/[^A-Za-z]/g, '');
  return (pkg ? `App ${pkg}` : 'Smart App').slice(0, 48);
}

function cleanDescription(raw) {
  let t = String(raw || '').replace(/\r/g, '');
  t = t.replace(/^#\s+[^\n]+\n+/, '');
  t = t.replace(/\*\*/g, '').replace(/^#{1,6}\s*/gm, '');
  t = t.replace(/[\u200e\u200f]/g, '');
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, 1400);
}

async function main() {
  const payload = JSON.parse((await readStdin()) || '{}');
  const BASE = String(payload.baseUrl || 'https://developer.myket.ir').replace(/\/$/, '');
  if (!payload.packageName || !payload.apkPath || !fs.existsSync(payload.apkPath)) throw new Error('بسته یا فایل APK پیدا نشد');
  if (!payload.iconPath || !fs.existsSync(payload.iconPath)) throw new Error('فایل آیکون پیدا نشد');
  const screenshots = (payload.screenshots || []).filter(f => f && fs.existsSync(f)).slice(0, 10);
  if (screenshots.length < 3) throw new Error(`حداقل ۳ اسکرین‌شات لازم است (موجود: ${screenshots.length})`);

  // ---------- 1) Login via Playwright only to get authenticated cookies ----------
  stage('login:start');
  const { chromium } = loadPlaywright();
  const executablePath = process.env.MYKET_CHROMIUM || ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(file => fs.existsSync(file));
  const requestedProfile = payload.profileDir || path.join(OC_TMP, 'myket-profile');
  const profileDir = /^\/home\//.test(requestedProfile) ? path.join(OC_TMP, 'myket-profile') : requestedProfile;
  fs.mkdirSync(profileDir, { recursive: true });
  async function launch(dir) {
    return chromium.launchPersistentContext(dir, { headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1366, height: 950 }, locale: 'fa-IR' });
  }
  let ctx;
  try { ctx = await launch(profileDir); }
  catch { ctx = await launch(path.join(OC_TMP, `myket-profile-run-${Date.now()}`)); }
  const page = ctx.pages()[0] || await ctx.newPage();
  let cookies;
  try {
    await page.goto(`${BASE}/fa/`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(2800);
    let body = await page.locator('body').innerText().catch(() => '');
    let logged = /داشبورد پنل|userMenuBtn/.test(body) || (await page.locator('#userMenuBtn').count()) > 0 || /\/fa\/dashboard/.test(page.url());
    if (!logged) {
      stage('login:form');
      if (!payload.username || !payload.password) throw new Error('نشست مایکت منقضی است و اعتبارنامه‌ای در دسترس نیست');
      const email = page.locator('input[type="email"], input[formcontrolname="email"], input[formcontrolname="identifier"], input').first();
      await email.fill(String(payload.username));
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: /ادامه|ورود/ }).first().click().catch(() => {});
      await page.waitForTimeout(3000);
      const pwd = page.locator('input[type="password"]');
      if (!(await pwd.count())) {
        const b = await page.locator('body').innerText().catch(() => '');
        if (/کد تایید|کد تأیید|OTP|رمز یکبار/.test(b)) return { ok: false, needsOtp: true, stage: 'login:otp', message: 'پنل مایکت کد تأیید خواست؛ لطفاً یک‌بار ورود را در مرورگر کامل کن.', log };
        throw new Error('ورود به پنل مایکت ناموفق بود');
      }
      await pwd.first().fill(String(payload.password));
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: /ادامه|ورود/ }).first().click().catch(() => {});
      await page.waitForTimeout(4500);
      body = await page.locator('body').innerText().catch(() => '');
      if (/کد تایید|کد تأیید|رمز یکبار|OTP/.test(body)) return { ok: false, needsOtp: true, stage: 'login:otp', message: 'پنل مایکت کد تأیید خواست؛ لطفاً یک‌بار ورود را در مرورگر کامل کن.', log };
      if (await page.locator('input[type="password"]').count()) throw new Error('ورود به پنل مایکت ناموفق بود؛ نام کاربری/رمز را بررسی کن');
    }
    cookies = await ctx.cookies(BASE);
  } finally {
    await ctx.close().catch(() => {});
  }
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  const xsrfCookie = cookies.find(c => c.name === 'XSRF-TOKEN');
  if (!cookieHeader || !cookies.some(c => c.name === 'myketAccessToken')) {
    return { ok: false, needsLogin: true, stage: 'login:cookies', message: 'نشست مایکت معتبر نیست؛ ورود دوباره لازم است.', log };
  }
  const baseHeaders = {
    cookie: cookieHeader,
    'x-xsrf-token': decodeURIComponent(xsrfCookie?.value || ''),
    origin: BASE,
    referer: `${BASE}/fa/applications`,
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  };
  async function api(pathname, opts = {}) {
    const headers = { ...baseHeaders, accept: 'application/json, text/plain, */*', ...(opts.headers || {}) };
    if (opts.json !== undefined) headers['content-type'] = 'application/json;charset=UTF-8';
    const res = await fetch(BASE + pathname, {
      method: opts.method || 'GET', headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
      signal: AbortSignal.timeout(90_000),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  }
  async function uploadImage(filePath) {
    const buf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    const form = new FormData();
    form.append('files[]', new Blob([buf], { type: mime }), path.basename(filePath));
    const res = await fetch(`${BASE}/raven/api/images`, {
      method: 'POST', headers: { ...baseHeaders, accept: 'application/json, text/plain, */*' },
      body: form, signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    const url = json?.files?.[0]?.url || json?.files?.[0]?.link || json?.url || '';
    return { status: res.status, text, json, url };
  }
  async function tusUpload(apkPath) {
    const buf = fs.readFileSync(apkPath);
    const endpoint = `${BASE}/raven/developers/apk`;
    const createRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...baseHeaders, accept: '*/*', referer: `${BASE}/fa/applications/new`,
        'Tus-Resumable': '1.0.0', 'Upload-Length': String(buf.length),
        'Upload-Metadata': `filename ${b64(path.basename(apkPath))},filetype ${b64('application/vnd.android.package-archive')}`,
        'content-length': '0',
      },
      signal: AbortSignal.timeout(60_000),
    });
    if (createRes.status !== 201 && createRes.status !== 200) throw new Error(`TUS create failed (${createRes.status}): ${(await createRes.text()).slice(0, 200)}`);
    const uploadUrl = new URL(createRes.headers.get('location') || '', endpoint).toString();
    let lastLocation = createRes.headers.get('location') || '';
    const chunkSize = 256000;
    let offset = 0;
    while (offset < buf.length) {
      const end = Math.min(buf.length, offset + chunkSize);
      let patch = null; let txt = '';
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          patch = await fetch(uploadUrl, {
            method: 'PATCH',
            headers: { ...baseHeaders, accept: '*/*', referer: `${BASE}/fa/applications/new`, 'Tus-Resumable': '1.0.0', 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream' },
            body: buf.subarray(offset, end), signal: AbortSignal.timeout(90_000),
          });
          txt = await patch.text();
          if ([409, 423, 500, 502, 503, 504].includes(patch.status)) throw new Error(`retry status ${patch.status}`);
          break;
        } catch (err) {
          if (attempt === 3) throw new Error(`TUS patch failed at ${offset}: ${(err?.message || String(err)) || txt}`.slice(0, 300));
          await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
        }
      }
      if (!patch || (patch.status !== 204 && patch.status !== 200)) throw new Error(`TUS patch failed status=${patch?.status} offset=${offset}: ${txt.slice(0, 200)}`);
      const loc = patch.headers.get('location');
      if (loc) lastLocation = loc;
      offset = Number(patch.headers.get('upload-offset') || end);
      stage('apk:chunk', { offset });
    }
    if (!lastLocation || /\/raven\//.test(lastLocation)) {
      // Fallback: most TUS servers return final resource URL in Location on last PATCH; try HEAD/absolute
      if (!lastLocation) throw new Error('آدرس نهایی آپلود APK از سرور دریافت نشد');
    }
    return lastLocation.startsWith('http') ? lastLocation : new URL(lastLocation, BASE).toString();
  }
  const deepFind = (node, predicate, depth = 0) => {
    if (!node || depth > 7) return null;
    if (predicate(node)) return node;
    if (Array.isArray(node)) { for (const item of node) { const found = deepFind(item, predicate, depth + 1); if (found) return found; } return null; }
    if (typeof node === 'object') { for (const value of Object.values(node)) { const found = deepFind(value, predicate, depth + 1); if (found) return found; } }
    return null;
  };
  const pkg = String(payload.packageName);

  // ---------- 2) Categories & app existence ----------
  stage('categories');
  const categoryKey = String(payload.category || payload.plan?.category || 'utility').toLowerCase();
  let categoryId = CATEGORY_IDS[categoryKey] || 14;
  try {
    const cats = await api('/api/categories?lang=fa');
    const flat = [];
    const collect = (node, depth = 0) => {
      if (!node || depth > 6) return;
      if (Array.isArray(node)) { node.forEach(n => collect(n, depth + 1)); return; }
      if (typeof node === 'object') {
        const id = Number(node.categoryId ?? node.id ?? node.value);
        const title = String(node.title || node.name || node.categoryName || node.faTitle || '');
        if (Number.isFinite(id) && title) flat.push({ id, title });
        Object.values(node).forEach(v => { if (v && typeof v === 'object') collect(v, depth + 1); });
      }
    };
    collect(cats.json);
    const re = CATEGORY_RE[categoryKey] || CATEGORY_RE.utility;
    const match = flat.find(c => re.test(c.title));
    if (match) categoryId = match.id;
  } catch { /* use mapping */ }

  const exist = await api(`/api/applications/${encodeURIComponent(pkg)}/exist?lang=fa`);
  const repeated = Boolean(exist.json?.isRepeated ?? exist.json?.data?.isRepeated);
  const owned = Boolean(exist.json?.isOwnedByDeveloper ?? exist.json?.data?.isOwnedByDeveloper);
  stage('exist', { repeated, owned });
  if (repeated && !owned) return { ok: false, stage: 'exist', message: `پکیج ${pkg} قبلاً توسط حساب دیگری در مایکت ثبت شده است.`, log };

  const isUpdate = Boolean(payload.isUpdate) && repeated;
  if (!repeated) {
    stage('apk:upload');
    const apkLink = await tusUpload(payload.apkPath);
    stage('app:create');
    const created = await api('/api/applications?lang=fa', { method: 'POST', json: { apkLink, packageName: null } });
    if (created.status >= 300 || (created.json && created.json.messageCode && !/Success/i.test(created.json.messageCode))) {
      return { ok: false, stage: 'app:create', message: `ساخت اپ در مایکت ناموفق بود: ${clean(created.text, 260)}`, log };
    }
  } else if (isUpdate) {
    stage('update:apk-upload');
    const apkLink = await tusUpload(payload.apkPath);
    stage('update:release');
    const attempts = [
      { method: 'POST', path: `/api/applications/${encodeURIComponent(pkg)}/releases?lang=fa`, body: { apkLink } },
      { method: 'POST', path: `/api/applications/${encodeURIComponent(pkg)}/releases/new?lang=fa`, body: { apkLink } },
      { method: 'PUT', path: `/api/applications/${encodeURIComponent(pkg)}/releases?lang=fa`, body: { apkLink } },
    ];
    let releaseOk = false; let lastErr = '';
    for (const attempt of attempts) {
      const res = await api(attempt.path, { method: attempt.method, json: attempt.body });
      if (res.status >= 200 && res.status < 300 && !(res.json?.messageCode && /Error|Fail/i.test(String(res.json.messageCode)))) { releaseOk = true; stage('update:release-ok', { path: attempt.path }); break; }
      lastErr = `${res.status} ${clean(res.text, 160)}`;
    }
    if (!releaseOk) return { ok: false, stage: 'update:release', message: `ساخت نسخهٔ جدید برای اپ منتشرشده در API مایکت ناموفق بود: ${lastErr}`, log };
  }

  // ---------- 3) Idempotent state check ----------
  const detail = await api(`/api/applications/${encodeURIComponent(pkg)}/?fields=publicKey,defaultStoreInfo,hasInApp&lang=fa`);
  const stateKeys = new Set(['appState', 'editState', 'totalState', 'releaseState', 'state', 'status']);
  const states = [];
  const collectStates = (node, depth = 0) => {
    if (!node || depth > 7) return;
    if (Array.isArray(node)) { node.forEach(item => collectStates(item, depth + 1)); return; }
    if (typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (stateKeys.has(key) && typeof value === 'string') states.push(value);
        else if (value && typeof value === 'object') collectStates(value, depth + 1);
      }
    }
  };
  collectStates(detail.json);
  const appState = states.join(' ');
  const inReviewAlready = /WaitingForApproval|InReview|PendingApproval/i.test(appState) && !/JustCreated|ReservedPackageName/i.test(appState);
  const keyLookup = async () => {
    const res = await api(`/api/applications/${encodeURIComponent(pkg)}/?fields=publicKey,defaultStoreInfo,hasInApp&lang=fa`);
    return String(deepFind(res.json, v => typeof v === 'string' && /^MIGf[A-Za-z0-9+/=]{60,}$/.test(v)) || res.json?.publicKey || res.json?.data?.publicKey || '');
  };
  const publicKeyEarly = await keyLookup();
  if (inReviewAlready || /WaitingForApproval|Published/i.test(appState)) {
    stage('already:submitted', { appState });
    const key = publicKeyEarly || (await keyLookup());
    return { ok: true, published: /Published/i.test(appState), inReview: !/Published/i.test(appState), stage: 'از قبل ارسال شده برای بررسی', message: `اپ در وضعیت ${appState} است؛ ارسال تکراری انجام نشد.`, appUrl: `https://myket.ir/app/${pkg}`, ...(key ? { billingPublicKey: key } : {}), log };
  }

  // ---------- 4) Basic info (icon + category + names + description) ----------
  stage('basic-info');
  const iconUpload = await uploadImage(payload.iconPath);
  if (!iconUpload.url) return { ok: false, stage: 'icon:upload', message: `آپلود آیکون ناموفق بود: ${iconUpload.status} ${clean(iconUpload.text, 180)}`, log };
  const titleEn = englishTitle(payload);
  const description = cleanDescription(payload.description || payload.plan?.storeDescription || payload.tagline || payload.appName);
  const basicPayload = {
    categoryId,
    iconLink: iconUpload.url,
    translationInfos: [
      { language: 'Fa', title: String(payload.appName || titleEn).slice(0, 120), description },
      { language: 'En', title: titleEn, description: '' },
    ],
    creatorEmail: String(payload.username || ''),
    creatorSite: 'https://amiraligrr.ir',
    creatorPhone: '',
    appStores: [{ storeId: 1, price: 0 }],
  };
  const basic = await api(`/api/applications/${encodeURIComponent(pkg)}/?lang=fa`, { method: 'PUT', json: basicPayload });
  if (basic.status < 200 || basic.status >= 300) {
    const msg = basic.text || '';
    if (/EditNotPossible|امکان ویرایش وجود ندارد|WaitingForApproval|در حال بررسی/.test(msg)) {
      if (isUpdate) {
        stage('update:basic-info-skipped');
      } else {
        stage('already:in-review-detected');
        const key = publicKeyEarly || (await keyLookup());
        return { ok: true, published: false, inReview: true, stage: 'از قبل ارسال شده برای بررسی', message: 'اپ در حال بررسی مایکت است؛ ارسال یا ویرایش تکراری انجام نشد.', appUrl: `https://myket.ir/app/${pkg}`, ...(key ? { billingPublicKey: key } : {}), log };
      }
    } else {
      return { ok: false, stage: 'basic-info', message: `ذخیرهٔ اطلاعات پایه ناموفق بود: ${clean(msg, 260)}`, log };
    }
  }

  // ---------- 5) Screenshots ----------
  stage('screenshots');
  let existingShots = 0;
  try {
    const res = await api(`/api/applications/${encodeURIComponent(pkg)}/resources?lang=fa`);
    const list = Array.isArray(res.json) ? res.json : (res.json?.data || res.json?.resources || []);
    if (Array.isArray(list)) existingShots = list.filter(r => String(r.resourceType) === 'ScreenShot' && r.editState !== 'Rejected').length;
  } catch { /* ignore */ }
  if (existingShots < 3) {
    const uploaded = [];
    for (const file of screenshots) {
      const r = await uploadImage(file);
      if (!r.url) return { ok: false, stage: 'screenshot:upload', message: `آپلود اسکرین‌شات ${path.basename(file)} ناموفق بود: ${r.status} ${clean(r.text, 160)}`, log };
      uploaded.push({ id: null, resourceLink: r.url, action: 'Add' });
    }
    const saveShots = await api(`/api/applications/${encodeURIComponent(pkg)}/resources/screenshot?lang=fa`, { method: 'POST', json: { reorder: false, items: uploaded } });
    if (saveShots.status < 200 || saveShots.status >= 300) return { ok: false, stage: 'screenshot:save', message: `ثبت اسکرین‌شات‌ها ناموفق بود: ${clean(saveShots.text, 240)}`, log };
  }

  // ---------- 6) Readiness + submit for review ----------
  stage('can-send');
  const canSend = await api(`/api/applications/${encodeURIComponent(pkg)}/can-send?lang=fa`);
  const canSendJson = canSend.json?.data || canSend.json || {};
  if (canSendJson.canSend === false) {
    const errors = canSendJson.errors || canSendJson.errorList || canSend.text;
    return { ok: false, stage: 'can-send', message: `مایکت هنوز اجازهٔ ارسال نمی‌دهد: ${clean(JSON.stringify(errors), 320)}`, log };
  }
  if (payload.autoSubmit === false) {
    return { ok: true, published: false, inReview: false, stage: 'پیش‌نویس آماده', message: 'اطلاعات کامل و آمادهٔ ارسال ذخیره شد (ارسال خودکار خاموش است).', appUrl: `https://myket.ir/app/${pkg}`, ...(publicKeyEarly ? { billingPublicKey: publicKeyEarly } : {}), log };
  }
  stage('confirm');
  const confirm = await api(`/api/applications/${encodeURIComponent(pkg)}/confirm?lang=fa`, { method: 'PUT', json: { isManualPublish: false, message: '', attachments: [] } });
  const confirmJson = confirm.json || {};
  if (confirm.status >= 300 || (confirmJson.messageCode && !/Success/i.test(String(confirmJson.messageCode)))) {
    return { ok: false, stage: 'confirm', message: `ارسال برای بررسی ناموفق بود: ${clean(confirm.text, 260)}`, log };
  }

  // ---------- 7) Billing public key + SKUs ----------
  stage('public-key');
  const billingPublicKey = publicKeyEarly || (await keyLookup());
  const productsCreated = [];
  const productErrors = [];
  const products = Array.isArray(payload.products) ? payload.products : (() => { try { return JSON.parse(payload.productsJson || '[]'); } catch { return []; } })();
  for (const product of products || []) {
    try {
      const skuId = String(product.skuId || '').trim();
      if (!/^[_a-zA-Z0-9][_a-zA-Z0-9.\-]*$/.test(skuId)) { productErrors.push(`${skuId || '?'}: skuId نامعتبر`); continue; }
      const title = String(product.farsiTitle || product.title || 'محصول ویژه').slice(0, 50);
      let price = Math.max(1000, Math.round(Number(product.price || 50000) / 10) * 10);
      if (price > 2_000_000_000) price = 2_000_000_000;
      const ex = await api(`/api/applications/${encodeURIComponent(pkg)}/skus/${encodeURIComponent(skuId)}/exist?lang=fa`);
      if (ex.json?.isRepeated === true || ex.json?.data?.isRepeated === true || ex.json?.exist === true) { productsCreated.push({ skuId, existed: true }); continue; }
      const sku = await api(`/api/applications/${encodeURIComponent(pkg)}/skus?lang=fa`, {
        method: 'POST',
        json: {
          skuStores: [{ storeId: 1, price }],
          skuTranslationInfo: [{ language: 'Fa', title, description: '' }, { language: 'En', title: '', description: '' }],
          skuId, type: 'Product', isActive: true,
        },
      });
      if (sku.status >= 200 && sku.status < 300) productsCreated.push({ skuId, title, price });
      else productErrors.push(`${skuId}: ${clean(sku.text, 120)}`);
    } catch (err) { productErrors.push(String((err?.message || String(err)) || err).slice(0, 120)); }
  }
  return {
    ok: true, published: false, inReview: true, stage: 'ارسال برای بررسی',
    message: 'برنامه با موفقیت در پنل مایکت ثبت و برای بررسی ارسال شد.',
    appUrl: `https://myket.ir/app/${pkg}`,
    ...(billingPublicKey ? { billingPublicKey } : {}),
    productsCreated, productErrors: productErrors.slice(0, 5), log,
  };
}

main().then(result => {
  process.stdout.write(JSON.stringify(result));
  process.exit(result.ok ? 0 : 2);
}).catch(err => {
  process.stdout.write(JSON.stringify({ ok: false, stage: 'error', message: String(err?.message || err).slice(0, 700), log }));
  process.exit(1);
});
