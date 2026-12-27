import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpencodeClient } from '../src/opencode/client.js';
import type { AppConfig, AppSecrets } from '../src/config/index.js';

const config: AppConfig['opencode'] = {
  autoDiscover: false, baseUrl: '', username: 'opencode', provider: 'opencode-go',
  model: 'deepseek-v4.1-flash', variant: 'max', agent: 'appfactory-analyst',
  timeoutMs: 300000, analysisTimeoutMs: 600000,
};
const secrets: AppSecrets = { apiToken: 'x'.repeat(40), telegramBotToken: '', opencodePassword: '', proxyUsername: '', proxyPassword: '' };

test('OpenCode connector uses documented environment configuration', () => {
  process.env.APPFACTORY_OPENCODE_URL = 'http://127.0.0.1:12483';
  process.env.APPFACTORY_OPENCODE_PASSWORD = 'test-password';
  const client = new OpencodeClient(() => config, () => secrets);
  const discovery = client.discover(true);
  assert.equal(discovery.baseUrl, 'http://127.0.0.1:12483');
  assert.equal(discovery.password, 'test-password');
  assert.equal(discovery.source, 'environment');
  delete process.env.APPFACTORY_OPENCODE_URL;
  delete process.env.APPFACTORY_OPENCODE_PASSWORD;
});

test('OpenCode connector reports missing configuration instead of inventing an endpoint', () => {
  delete process.env.APPFACTORY_OPENCODE_URL;
  delete process.env.APPFACTORY_OPENCODE_PASSWORD;
  const client = new OpencodeClient(() => config, () => secrets);
  assert.throws(() => client.discover(true), /not discovered/i);
});
