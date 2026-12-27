import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ArionClient } from '../src/arion/client.js';
import type { ConfigStore } from '../src/config/index.js';

interface MockApp {
  app_id: string;
  name: string;
  package_name: string;
  current_version?: string;
  description?: string;
  category?: string;
  oauth?: { client_id: string; redirect_uris: string[]; allowed_scopes: string[]; status: string };
  modules?: Array<{ key: string; enabled: boolean }>;
}

async function startMockArion() {
  const apps: MockApp[] = [];
  const schemas: Array<{ id: number; app_id: string; name: string; fields: unknown[]; enabled: boolean }> = [];
  const calls: Array<{ method: string; path: string; csrf: string | undefined; body: unknown }> = [];
  let loginCalls = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      const path = url.pathname;
      calls.push({ method: req.method || 'GET', path: `${path}${url.search}`, csrf: req.headers['x-csrf-token'] as string | undefined, body });
      const json = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(payload));
      };
      if (req.method === 'POST' && path === '/auth/login') {
        loginCalls++;
        if (body.username !== 'owner' || body.password !== 'secret-pass') {
          return json(401, { error: { code: 'invalid_credentials', message: 'Invalid username or password.' } });
        }
        return json(200, {
          data: { owner: { username: 'owner', name: 'Owner' }, csrf_token: 'csrf-token-1', expires_at: '2099-01-01 00:00:00' },
        }, { 'set-cookie': 'arion_session=session-cookie; Path=/; HttpOnly' });
      }
      if (req.headers.cookie !== 'arion_session=session-cookie') {
        return json(401, { error: { code: 'unauthorized', message: 'Owner session required.' } });
      }
      if (req.method === 'GET' && path === '/auth/me') {
        return json(200, { data: { owner: { username: 'owner', name: 'Owner' } } });
      }
      if (req.method === 'GET' && path === '/apps') {
        return json(200, { data: { items: apps.map(app => ({ app_id: app.app_id, name: app.name, package_name: app.package_name, current_version: app.current_version, connection_status: 'never' })) } });
      }
      if (req.method === 'POST' && path === '/apps') {
        if (req.headers['x-csrf-token'] !== 'csrf-token-1') return json(403, { error: { code: 'csrf_invalid', message: 'Invalid CSRF token.' } });
        const app: MockApp = {
          app_id: 'app_mock1',
          name: String(body.name),
          package_name: String(body.package_name),
          description: String(body.description || ''),
          category: String(body.category || 'utility'),
          current_version: String(body.current_version || '1.0.0'),
          oauth: { client_id: 'arion_app_app_mock1', redirect_uris: ['arion-com.example.other://oauth/callback'], allowed_scopes: ['openid', 'profile'], status: 'active' },
          modules: [
            { key: 'analytics', enabled: false },
            { key: 'records', enabled: true },
            { key: 'remote_config', enabled: true },
            { key: 'branding', enabled: false },
            { key: 'error_reports', enabled: true },
            { key: 'cloud_sync', enabled: true },
            { key: 'ads', enabled: true },
            { key: 'our_apps', enabled: true },
          ],
        };
        apps.push(app);
        return json(201, { data: { app: { app_id: app.app_id, name: app.name, package_name: app.package_name }, client_api_key: 'arion_pk_mock_public' } });
      }
      const appMatch = path.match(/^\/apps\/([^/]+)$/);
      if (req.method === 'GET' && appMatch) {
        const app = apps.find(item => item.app_id === decodeURIComponent(appMatch[1]));
        if (!app) return json(404, { error: { code: 'app_not_found', message: 'Application not found.' } });
        return json(200, { data: {
          app_id: app.app_id, name: app.name, package_name: app.package_name, current_version: app.current_version,
          connection_status: 'connected', sdk_version: '1.0.0', last_connected_at: '2026-12-23 10:00:00',
          oauth: app.oauth, modules: app.modules,
          verification: { modules_verified: true, reported_modules: ['analytics', 'records'], verified_modules: ['analytics', 'records'], pending_modules: [] },
        } });
      }
      if (req.method === 'PATCH' && appMatch) {
        if (req.headers['x-csrf-token'] !== 'csrf-token-1') return json(403, { error: { code: 'csrf_invalid', message: 'Invalid CSRF token.' } });
        const app = apps.find(item => item.app_id === decodeURIComponent(appMatch[1]));
        if (!app) return json(404, { error: { code: 'app_not_found', message: 'Application not found.' } });
        app.name = String(body.name || app.name);
        app.description = String(body.description || app.description || '');
        app.category = String(body.category || app.category || 'utility');
        return json(200, { data: { app_id: app.app_id, name: app.name, package_name: app.package_name } });
      }
      const keyMatch = path.match(/^\/apps\/([^/]+)\/key$/);
      if (req.method === 'GET' && keyMatch) return json(200, { data: { client_api_key: 'arion_pk_mock_public' } });
      const modulesMatch = path.match(/^\/apps\/([^/]+)\/modules$/);
      if (modulesMatch) {
        const app = apps.find(item => item.app_id === decodeURIComponent(modulesMatch[1]));
        if (!app) return json(404, { error: { code: 'app_not_found', message: 'Application not found.' } });
        if (req.method === 'PUT') {
          if (req.headers['x-csrf-token'] !== 'csrf-token-1') return json(403, { error: { code: 'csrf_invalid', message: 'Invalid CSRF token.' } });
          const patch = (body.modules || {}) as Record<string, boolean>;
          for (const module of app.modules || []) {
            if (module.key in patch) module.enabled = Boolean(patch[module.key]);
          }
        }
        return json(200, { data: { modules: app.modules } });
      }
      const clientMatch = path.match(/^\/identity\/clients\/([^/]+)$/);
      if (req.method === 'PUT' && clientMatch) {
        if (req.headers['x-csrf-token'] !== 'csrf-token-1') return json(403, { error: { code: 'csrf_invalid', message: 'Invalid CSRF token.' } });
        const app = apps.find(item => item.app_id === decodeURIComponent(clientMatch[1]));
        if (!app) return json(404, { error: { code: 'app_not_found', message: 'Application not found.' } });
        app.oauth!.redirect_uris = (body.redirect_uris as string[]) || app.oauth!.redirect_uris;
        return json(200, { data: { client_id: app.oauth!.client_id, redirect_uris: app.oauth!.redirect_uris } });
      }
      if (req.method === 'GET' && path === '/schemas') {
        const appId = url.searchParams.get('app_id');
        return json(200, { data: { items: schemas.filter(item => item.app_id === appId).map(item => ({ id: item.id, name: item.name, enabled: item.enabled })) } });
      }
      if (req.method === 'POST' && path === '/schemas') {
        if (req.headers['x-csrf-token'] !== 'csrf-token-1') return json(403, { error: { code: 'csrf_invalid', message: 'Invalid CSRF token.' } });
        const schema = { id: schemas.length + 1, app_id: String(body.application_id), name: String(body.name), fields: body.fields as unknown[], enabled: true };
        schemas.push(schema);
        return json(201, { data: { id: schema.id, name: schema.name } });
      }
      return json(404, { error: { code: 'not_found', message: 'Not found' } });
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { baseUrl: `http://127.0.0.1:${port}`, apps, schemas, calls, server, loginCalls: () => loginCalls };
}

function fakeStore(baseUrl: string, withCredentials = true): ConfigStore {
  const config = {
    arion: {
      enabled: true,
      baseUrl,
      autoRegister: true,
      autoSchema: true,
      defaultCategory: 'utility',
    },
  };
  const secrets = {
    arionOwnerUsername: withCredentials ? 'owner' : '',
    arionOwnerPassword: withCredentials ? 'secret-pass' : '',
  };
  return {
    get: () => config,
    getSecrets: () => secrets,
  } as unknown as ConfigStore;
}

test('ArionClient registers an app, ensures OAuth redirect/modules/schema, and reuses it later', async () => {
  const mock = await startMockArion();
  try {
    const client = new ArionClient(fakeStore(mock.baseUrl));
    const first = await client.registerOrReuse({ name: 'تست اپ', packageName: 'ir.appfactory.demo', description: 'demo', category: 'utility' });
    assert.equal(first.appId, 'app_mock1');
    assert.equal(first.clientApiKey, 'arion_pk_mock_public');
    assert.equal(first.redirectUri, 'arion-ir.appfactory.demo://oauth/callback');
    assert.equal(first.oauthClientId, 'arion_app_app_mock1');
    assert.equal(first.schemaName, 'app_action');
    assert.equal(first.reused, false);
    assert.ok(first.enabledModules?.includes('analytics'));
    assert.ok(first.enabledModules?.includes('branding'));
    assert.ok(first.enabledModules?.includes('ads'));

    const app = mock.apps[0];
    assert.deepEqual(app.oauth?.redirect_uris, ['arion-ir.appfactory.demo://oauth/callback', 'arion-com.example.other://oauth/callback']);
    assert.equal(app.modules?.find(item => item.key === 'analytics')?.enabled, true);
    assert.equal(app.modules?.find(item => item.key === 'branding')?.enabled, true);
    assert.equal(mock.schemas.length, 1);
    assert.equal(mock.schemas[0].name, 'app_action');
    assert.equal((mock.schemas[0].fields[0] as { name: string }).name, 'action');

    // Every write carried the owner CSRF token.
    for (const call of mock.calls.filter(item => item.method !== 'GET' && item.path !== '/auth/login')) {
      assert.equal(call.csrf, 'csrf-token-1', `${call.method} ${call.path} should include CSRF`);
    }

    const second = await client.registerOrReuse({ name: 'تست اپ', packageName: 'ir.appfactory.demo', description: 'demo 2' });
    assert.equal(second.reused, true);
    assert.equal(second.appId, 'app_mock1');
    assert.equal(second.redirectUri, 'arion-ir.appfactory.demo://oauth/callback');
    assert.equal(mock.apps.length, 1);
    assert.equal(mock.schemas.length, 1);
  } finally {
    await new Promise<void>(resolve => mock.server.close(() => resolve()));
  }
});

test('ArionClient testConnection verifies credentials without exposing secrets and works with stored or override credentials', async () => {
  const mock = await startMockArion();
  try {
    const client = new ArionClient(fakeStore(mock.baseUrl));
    const ok = await client.testConnection();
    assert.equal(ok.ok, true);
    assert.equal(ok.authenticated, true);
    assert.equal(ok.owner?.username, 'owner');
    assert.equal(ok.appCount, 0);
    assert.equal(ok.error, null);
    assert.ok(!JSON.stringify(ok).includes('secret-pass'));
    assert.ok(!JSON.stringify(ok).includes('session-cookie'));

    const bad = await client.testConnection({ username: 'owner', password: 'wrong-password' });
    assert.equal(bad.ok, false);
    assert.equal(bad.authenticated, false);
    assert.ok(bad.error?.includes('login failed'));

    const missing = new ArionClient(fakeStore(mock.baseUrl, false));
    const missingResult = await missing.testConnection();
    assert.equal(missingResult.ok, false);
    assert.match(missingResult.error || '', /credentials are not configured/);

    const summary = await client.fetchAppSummary('missing-app');
    assert.equal(summary, null);
  } finally {
    await new Promise<void>(resolve => mock.server.close(() => resolve()));
  }
});
