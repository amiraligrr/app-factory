import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const runtimeFile = path.join(os.homedir(), '.config', 'appfactory', 'runtime.json');
let token = '';
try { token = (JSON.parse(fs.readFileSync(runtimeFile, 'utf8')) as { token?: string }).token || ''; } catch { /* core not running */ }

let apiAvailable = false;
try {
  const res = await fetch('http://127.0.0.1:4781/api/health', { signal: AbortSignal.timeout(2000) });
  apiAvailable = res.ok && Boolean(token);
} catch { apiAvailable = false; }

const skip = apiAvailable ? false : 'AppFactory core is not running (integration test skipped)';
const headers = { 'x-appfactory-token': token };

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:4781/api${path}`, {
    method,
    headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

test('real OpenCode service and DeepSeek model are available', { skip, timeout: 60_000 }, async () => {
  const result = await api<{ ok: boolean; serviceOnline: boolean; authOk: boolean; modelAvailable: boolean; version: string | null }>('/setup/test-opencode', 'POST');
  assert.equal(result.serviceOnline, true);
  assert.equal(result.authOk, true);
  assert.equal(result.modelAvailable, true);
  assert.ok(result.version);
});

test('real Psiphon proxy health and fail-closed leak test pass', { skip, timeout: 90_000 }, async () => {
  const result = await api<{ passed: boolean; proxyCheckOk: boolean; noSilentFallback: boolean; proxiedExitIp: string | null }>('/network/leak-test', 'POST');
  assert.equal(result.proxyCheckOk, true);
  assert.equal(result.noSilentFallback, true);
  assert.ok(result.passed);
  assert.ok(result.proxiedExitIp);
});

test('research memory persists sessions and opportunities', { skip, timeout: 30_000 }, async () => {
  const history = await api<{ sessions: Array<{ id: string; status: string }> }>('/research/history');
  assert.ok(history.sessions.length > 0);
  const opportunities = await api<{ opportunities: Array<{ id: string; title: string; reportMdPath: string }> }>('/opportunities?limit=20');
  assert.ok(opportunities.opportunities.length > 0);
  const withReport = opportunities.opportunities.find(item => item.reportMdPath);
  assert.ok(withReport, 'at least one generated report expected after a real research cycle');
});

test('real report contains source URLs and store evidence, not fabricated placeholders', { skip, timeout: 30_000 }, async () => {
  const opportunities = await api<{ opportunities: Array<{ id: string; reportMdPath: string }> }>('/opportunities?limit=20');
  const candidate = opportunities.opportunities.find(item => item.reportMdPath);
  assert.ok(candidate);
  const report = await api<Record<string, unknown>>(`/opportunities/${candidate.id}/report?format=json`);
  const demand = report.demandEvidence as { sources: Array<{ url: string }> };
  assert.ok(demand.sources.length > 0);
  assert.ok(demand.sources.every(s => /^https?:\/\//.test(s.url)));
  const competitors = report.competitors as { myket: { listings: unknown[] }; cafebazaar: { listings: unknown[] }; googlePlay: { listings: unknown[] } };
  assert.ok(competitors.myket.listings.length + competitors.cafebazaar.listings.length + competitors.googlePlay.listings.length > 0);
  assert.ok(!JSON.stringify(report).includes('install_count_placeholder'));
});

test('owner-approved Android build produced a valid APK and a real build prompt', { skip, timeout: 30_000 }, async () => {
  const builds = await api<{ builds: Array<{ id: string; status: string; buildPrompt: string; apkPath: string; plan: { appName?: string; packageName?: string } }> }>('/builds');
  const completed = builds.builds.find(build => build.status === 'completed' && build.apkPath);
  assert.ok(completed, 'a completed build with an APK is expected after approval');
  assert.ok(completed.buildPrompt.length > 100, 'AI-generated build prompt should be stored');
  const response = await fetch(`http://127.0.0.1:4781/api/builds/${completed.id}/apk`, { headers });
  assert.equal(response.status, 200);
  const buffer = await response.arrayBuffer();
  assert.ok(buffer.byteLength > 1_000_000, 'APK should be a real package, not an empty placeholder');
});

test('Telegram connection is configured or explicitly unavailable', { skip, timeout: 30_000 }, async (t) => {
  const status = await api<{ status: { configured: boolean; ownerConfigured: boolean } }>('/telegram');
  if (!status.status.configured) { t.skip('Telegram token not configured'); return; }
  const result = await api<{ connection: { ok: boolean; username: string | null } }>('/telegram/test', 'POST');
  assert.equal(result.connection.ok, true);
});

test('browser availability is reported honestly', { skip, timeout: 20_000 }, async () => {
  const overview = await api<{ browser: { available: boolean } }>('/overview');
  assert.equal(typeof overview.browser.available, 'boolean');
});
