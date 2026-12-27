import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-queue-'));
process.env.APPFACTORY_DATA_DIR = tmp;
process.env.APPFACTORY_CONFIG_DIR = path.join(tmp, 'config');

const { TaskQueue } = await import('../src/queue/queue.js');
const { getDb } = await import('../src/db/index.js');

const keepAlive = setInterval(() => undefined, 1000);

test('persistent queue executes a registered task exactly once', async () => {
  const queue = new TaskQueue();
  let runs = 0;
  queue.register('demo', async (task) => { runs++; assert.equal(task.payload.value, 42); });
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('queue timeout')), 5000);
    queue.once('done', () => { clearTimeout(timer); resolve(); });
    queue.once('failed', ({ error }: { error: string }) => { clearTimeout(timer); reject(new Error(error)); });
  });
  queue.enqueue('demo', { value: 42 });
  assert.equal(queue.size(), 1);
  queue.start();
  await done;
  queue.stop();
  assert.equal(runs, 1);
  assert.equal(queue.size(), 0);
});

test('queue pause prevents claiming until resumed', async () => {
  const queue = new TaskQueue();
  let runs = 0;
  queue.register('demo2', async () => { runs++; });
  queue.pause();
  queue.enqueue('demo2', {}, { delayMs: 0 });
  await new Promise(r => setTimeout(r, 300));
  assert.equal(runs, 0);
  const done = new Promise<void>((resolve) => queue.once('done', () => resolve()));
  queue.start();
  queue.resume();
  await done;
  queue.stop();
  assert.equal(runs, 1);
});

test.after(() => {
  clearInterval(keepAlive);
  getDb().close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
