import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const WEB_ROOT_CANDIDATES = [
  process.env.WEB_ROOT,
  '/app/desktop',
  path.resolve(process.cwd(), 'desktop', 'dist'),
  path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'desktop', 'dist'),
].filter(Boolean);
const ROOT = WEB_ROOT_CANDIDATES.find(candidate => { try { return fs.existsSync(path.join(candidate, 'index.html')); } catch { return false; } }) || process.env.WEB_ROOT || '/app/desktop';
const HOST = process.env.WEB_HOST || '127.0.0.1';
const PORT = Number(process.env.WEB_PORT || 8088);
const CORE_HOST = '127.0.0.1';
const CORE_PORT = Number(process.env.APPFACTORY_PORT || 4781);
const CONFIG_DIR = process.env.APPFACTORY_CONFIG_DIR || path.join(process.env.HOME || os.homedir(), '.config', 'appfactory');
const RUNTIME = path.join(CONFIG_DIR, 'runtime.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

function runtimeToken() {
  try {
    const raw = JSON.parse(fs.readFileSync(RUNTIME, 'utf8'));
    return typeof raw.token === 'string' && raw.token.length > 20 ? raw.token : null;
  } catch { return null; }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function proxyApi(req, res) {
  const token = runtimeToken();
  if (!token) return sendJson(res, 503, { error: { message: 'AppFactory core is starting. Refresh in a few seconds.', code: 'core_starting' } });
  const headers = { ...req.headers, host: `127.0.0.1:${CORE_PORT}`, 'x-appfactory-token': token };
  delete headers['x-forwarded-for'];
  delete headers['x-real-ip'];
  const upstream = http.request({ host: CORE_HOST, port: CORE_PORT, path: req.url, method: req.method, headers }, upstreamRes => {
    const clean = { ...upstreamRes.headers };
    delete clean['transfer-encoding'];
    delete clean['connection'];
    res.writeHead(upstreamRes.statusCode || 502, clean);
    upstreamRes.pipe(res);
  });
  upstream.setTimeout(180_000, () => { upstream.destroy(new Error('Upstream timeout')); });
  upstream.on('error', err => {
    if (!res.headersSent) sendJson(res, 502, { error: { message: `Core unavailable: ${err.message}`, code: 'core_unavailable' } });
    else res.end();
  });
  req.pipe(upstream);
}

function serveStatic(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  let file = path.normalize(path.join(ROOT, pathname));
  if (!file.startsWith(path.resolve(ROOT) + path.sep) && file !== path.resolve(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (/\.\w+$/.test(pathname)) { res.writeHead(404); res.end('Not found'); return; }
    file = path.join(ROOT, 'index.html');
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(file);
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (!req.url) { res.writeHead(400); res.end('Bad request'); return; }
  if (req.url.startsWith('/api/')) return proxyApi(req, res);
  if (req.url === '/-/health') {
    const ready = Boolean(runtimeToken());
    return sendJson(res, ready ? 200 : 503, { ok: ready, service: 'appfactory-web', core: ready });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method not allowed'); return; }
  serveStatic(req, res);
});
server.listen(PORT, HOST, () => {
  console.log(`[appfactory-web] http://${HOST}:${PORT} → core ${CORE_HOST}:${CORE_PORT}`);
});
