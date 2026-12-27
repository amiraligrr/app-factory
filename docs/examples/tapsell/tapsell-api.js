const { chromium } = require('/home/amiraligrr/.nvm/versions/node/v24.18.0/lib/node_modules/playwright');

async function captureToken() {
  const context = await chromium.launchPersistentContext('/tmp/opencode/tapsell-agent-me', {
    headless: true, executablePath: '/snap/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1366, height: 950 }, locale: 'fa-IR',
  });
  const page = context.pages()[0] || await context.newPage();
  let token = '';
  page.on('request', r => {
    if (!token && r.url().includes('panel-api-mediation.tapsell.ir')) {
      const h = r.headers();
      if (h['authorization'] && /^Bearer /.test(h['authorization'])) token = h['authorization'];
    }
  });
  await page.goto('https://app.tapsell.ir/apps', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const deadline = Date.now() + 25000;
  while (!token && Date.now() < deadline) await page.waitForTimeout(300);
  await context.close().catch(() => {});
  if (!token) throw new Error('Could not capture Tapsell auth token');
  return token;
}

async function api(token, path, opts = {}) {
  const url = path.startsWith('http') ? path : 'https://panel-api-mediation.tapsell.ir' + path;
  const headers = {
    authorization: token,
    accept: 'application/json, text/plain, */*',
    origin: 'https://app.tapsell.ir',
    referer: 'https://app.tapsell.ir/apps',
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36',
    ...(opts.headers || {}),
  };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

module.exports = { captureToken, api };
