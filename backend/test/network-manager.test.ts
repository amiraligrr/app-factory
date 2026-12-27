import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NetworkManager, NetworkPolicyError } from '../src/network/manager.js';
import type { AppConfig, AppSecrets } from '../src/config/index.js';

const config: AppConfig['network'] = {
  protocol: 'http', host: '127.0.0.1', port: 8081, autoDetect: true, timeoutMs: 5000,
  healthIntervalMs: 120000, proxyRequired: true, storePolicy: 'direct',
  directDomains: ['myket.ir', 'cafebazaar.ir', 'localhost', '127.0.0.1'],
};
const secrets: AppSecrets = { apiToken: 'x'.repeat(40), telegramBotToken: '', opencodePassword: '', proxyUsername: '', proxyPassword: '' };

test('domain routing is explicit and stores use their configured policy', () => {
  const manager = new NetworkManager(() => config, () => secrets);
  assert.equal(manager.resolveRoute('https://news.ycombinator.com/').route, 'proxy');
  assert.equal(manager.resolveRoute('https://api.telegram.org/bot123/getMe').route, 'proxy');
  assert.equal(manager.resolveRoute('https://myket.ir/app/x').route, 'direct');
  assert.equal(manager.resolveRoute('https://cafebazaar.ir/s?q=x').route, 'direct');
  assert.equal(manager.resolveRoute('http://127.0.0.1:12483/api/info').route, 'direct');
});

test('proxy policy fails closed and never falls back to direct internet', async () => {
  const deadConfig = { ...config, port: 9, timeoutMs: 1500 };
  const manager = new NetworkManager(() => deadConfig, () => secrets);
  await assert.rejects(
    () => manager.fetchText('https://api.ipify.org?format=json', { timeoutMs: 1500, maxBytes: 50000 }),
    (err: unknown) => err instanceof NetworkPolicyError && err.code === 'proxy_failed' && err.route === 'proxy',
  );
});

test('explicit direct fetches are refused for proxy-only destinations by policy', async () => {
  const manager = new NetworkManager(() => config, () => secrets);
  await assert.rejects(
    () => manager.fetchText('https://github.com/', { route: 'direct', timeoutMs: 1000 }),
    (err: unknown) => err instanceof NetworkPolicyError && /Refusing direct fetch/.test(err.message),
  );
});
