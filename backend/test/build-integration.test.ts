import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { integrationGaps, patchArionBuildConfig, patchArionManifest } from '../src/build/service.js';
import type { ArionRegistration } from '../src/arion/client.js';

const templateDir = fileURLToPath(new URL('../../templates/android', import.meta.url));

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function scaffoldForTest(pkg: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-arion-'));
  fs.cpSync(templateDir, dir, { recursive: true });
  for (const file of walk(dir)) {
    if (!/\.(kt|kts|xml|toml|properties)$/.test(file)) continue;
    if (file.includes(`${path.sep}build${path.sep}`)) continue;
    let content = fs.readFileSync(file, 'utf8');
    content = content.replace(/com\.example\.myapplication/g, pkg);
    content = content.replace(/minSdk\s*=\s*\d+/g, 'minSdk = 26');
    fs.writeFileSync(file, content);
  }
  return dir;
}

test('scaffolded template satisfies every ARION/theme integration gate', () => {
  const workspace = scaffoldForTest('ir.appfactory.demo');
  try {
    const gaps = integrationGaps(workspace, 'ir.appfactory.demo');
    assert.deepEqual(gaps, []);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('ARION registration patches BuildConfig with quoted public key values and exact manifest redirect', () => {
  const workspace = scaffoldForTest('ir.appfactory.demo');
  try {
    const reg: ArionRegistration = {
      appId: 'app_abc123',
      clientApiKey: 'arion_pk_public_demo_key',
      baseUrl: 'https://arion.amiraligrr.ir/api/v1',
      redirectUri: 'arion-ir.appfactory.demo://oauth/callback',
      packageName: 'ir.appfactory.demo',
      name: 'Demo',
      reused: false,
      schemaName: 'app_action',
      oauthClientId: 'arion_app_app_abc123',
      enabledModules: ['analytics', 'records'],
    };
    patchArionBuildConfig(workspace, reg);
    const gradle = fs.readFileSync(path.join(workspace, 'app', 'build.gradle.kts'), 'utf8');
    assert.ok(gradle.includes('buildConfigField("String", "ARION_API_KEY", "\\"arion_pk_public_demo_key\\"")'));
    assert.ok(gradle.includes('buildConfigField("String", "ARION_APP_ID", "\\"app_abc123\\"")'));
    assert.ok(gradle.includes('buildConfigField("String", "ARION_REDIRECT_URI", "\\"arion-ir.appfactory.demo://oauth/callback\\"")'));
    assert.ok(gradle.includes('buildConfigField("String", "ARION_OAUTH_CLIENT_ID", "\\"arion_app_app_abc123\\"")'));
    assert.ok(!gradle.includes('APPFACTORY_ARION_API_KEY'));

    // Simulate the coding agent corrupting the OAuth scheme.
    const manifestPath = path.join(workspace, 'app', 'src', 'main', 'AndroidManifest.xml');
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    manifest = manifest.replace(/android:scheme="[^"]*"/, 'android:scheme="wrong-scheme"').replace('android:launchMode="singleTask"', '');
    fs.writeFileSync(manifestPath, manifest);
    patchArionManifest(workspace, reg.redirectUri);
    manifest = fs.readFileSync(manifestPath, 'utf8');
    assert.ok(manifest.includes('android:scheme="arion-ir.appfactory.demo"'));
    assert.ok(manifest.includes('android:host="oauth"'));
    assert.ok(manifest.includes('android:path="/callback"'));
    assert.ok(manifest.includes('android:launchMode="singleTask"'));
    assert.deepEqual(integrationGaps(workspace, 'ir.appfactory.demo'), []);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('integration gaps catch removed records, wrong scheme, wrong package and extra attribution issues', () => {
  const workspace = scaffoldForTest('ir.appfactory.demo');
  try {
    const contentPath = path.join(workspace, 'app', 'src', 'main', 'java', 'com', 'example', 'myapplication', 'AppContent.kt');
    let content = fs.readFileSync(contentPath, 'utf8');
    content = content.replace(/ARION\.record\([\s\S]*?\)\n/, '');
    fs.writeFileSync(contentPath, content);
    const manifestPath = path.join(workspace, 'app', 'src', 'main', 'AndroidManifest.xml');
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    manifest = manifest.replace('android:scheme="arion-ir.appfactory.demo"', 'android:scheme="arion-com.wrong.package"');
    fs.writeFileSync(manifestPath, manifest);
    const gaps = integrationGaps(workspace, 'ir.appfactory.demo');
    assert.ok(gaps.some(gap => gap.includes('app_action')));
    assert.ok(gaps.some(gap => gap.includes('arion-ir.appfactory.demo')));
    assert.ok(integrationGaps(workspace, 'ir.appfactory.other').some(gap => gap.includes('namespace و applicationId')));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
