import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLevel, ResourceManager } from '../src/resource/manager.js';
import type { AppConfig } from '../src/config/index.js';

const thresholds: AppConfig['resources'] = {
  warningAvailableMb: 1200, criticalAvailableMb: 500, recoveryAvailableMb: 1600,
  monitorIntervalMs: 5000, maxConcurrentResearch: 1, browserIdleShutdownMs: 600000,
};

test('resource levels honour thresholds and critical recovery hysteresis', () => {
  assert.equal(evaluateLevel(3000, 10, thresholds, 'normal').level, 'normal');
  assert.equal(evaluateLevel(1000, 10, thresholds, 'normal').level, 'warning');
  assert.equal(evaluateLevel(400, 10, thresholds, 'normal').level, 'critical');
  // During critical, do not resume until the stronger recovery threshold is crossed.
  assert.equal(evaluateLevel(1200, 10, thresholds, 'critical').level, 'critical');
  assert.equal(evaluateLevel(1700, 10, thresholds, 'critical').level, 'normal');
});

test('high swap usage warns but does not block research when RAM is above critical', () => {
  const result = evaluateLevel(1000, 96, thresholds, 'normal');
  assert.equal(result.level, 'warning');
  assert.match(result.reason, /Swap/);
  assert.equal(evaluateLevel(400, 96, thresholds, 'normal').level, 'critical');
});

test('resource snapshot exposes required fields and concurrency limit', () => {
  const manager = new ResourceManager(thresholds, () => 2);
  const snapshot = manager.sampleOnce();
  assert.ok(snapshot.totalMb > 0);
  assert.ok(snapshot.availableMb >= 0);
  assert.ok(snapshot.cpuPercent >= 0 && snapshot.cpuPercent <= 100);
  assert.equal(snapshot.concurrencyLimit, 1);
  assert.equal(snapshot.queueSize, 2);
  assert.ok(['normal', 'warning', 'critical'].includes(snapshot.level));
  assert.ok(snapshot.browser.rssMb >= 0);
  assert.ok(snapshot.opencode.rssMb >= 0);
});
