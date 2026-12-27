import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-memory-'));
process.env.APPFACTORY_DATA_DIR = tmp;
process.env.APPFACTORY_CONFIG_DIR = path.join(tmp, 'config');

const dbModule = await import('../src/db/index.js');
const research = await import('../src/db/research.js');
const memory = await import('../src/research/memory.js');
const { scoreOpportunity } = await import('../src/research/scoring.js');

function addCandidate(title: string, problem: string) {
  const session = research.createSession({ title: 'test session' });
  const score = scoreOpportunity({ demand: { score: 10, reason: 'test' } });
  return research.insertCandidate({
    sessionId: session.id, title, normalized: memory.normalizeCandidate(title, problem), concept: 'c', problem,
    targetUsers: 'u', solution: 's', gaps: 'g', differentiators: 'd', complexity: 'EASY',
    monetization: {}, score: score as unknown as Record<string, unknown>, totalScore: score.total,
    confidence: 'low', evidence: [],
  });
}

test('research memory detects near duplicates without another AI API', () => {
  addCandidate('Daily prayer time tracker', 'Users want a reliable daily prayer time tracker with alerts.');
  const duplicate = memory.findDuplicate('Prayer time tracker daily', 'A daily prayer time tracker with reliable alerts.');
  assert.ok(duplicate);
  assert.ok(duplicate.similarity >= 0.58);
  const fresh = memory.findDuplicate('Offline plant disease scanner', 'Identify plant diseases from a photo without internet.');
  assert.equal(fresh, null);
});

test('topic signatures catch differently-worded medicine duplicates', () => {
  addCandidate('همراه دارو', 'یادآور مصرف دارو، دفتر نسخه و پرونده سلامت خانواده با هشدار.');
  const duplicate = memory.findDuplicate('MediWallet', 'Medication schedule, prescription wallet and family health record with alarms.');
  assert.ok(duplicate, 'same product topic must be treated as a duplicate');
  assert.equal(memory.topicOf('دارو و نسخه و سلامت'), 'medication');
  assert.equal(memory.topicOf('خرج سفر و بودجه سفر'), 'travel_expense');
  assert.equal(memory.topicOf('نقشه آفلاین شهر و مسیر گردش'), 'travel_map');
  assert.notEqual(memory.topicOf('خرج سفر و بودجه سفر'), memory.topicOf('نقشه آفلاین شهر و مسیر گردش'));
});

test('candidate status persists and rejected ideas remain in memory', () => {
  const candidate = addCandidate('Offline plant disease scanner', 'Identify plant diseases from a photo without internet.');
  assert.equal(candidate.status, 'new');
  research.updateCandidateStatus(candidate.id, 'rejected');
  const updated = research.getCandidate(candidate.id);
  assert.equal(updated?.status, 'rejected');
  assert.ok(research.listNormalizedCandidates().some(c => c.id === candidate.id));
});

test('sessions and source URLs persist', () => {
  const session = research.createSession({ title: 'persistence session', query: 'test' });
  research.addSource({ sessionId: session.id, url: 'https://news.ycombinator.com/item?id=1', title: 'HN', sourceType: 'hacker_news', excerpt: 'real excerpt' });
  const loaded = research.getSession(session.id);
  assert.equal(loaded?.sourceCount, 1);
  assert.equal(research.listSources(session.id)[0].url, 'https://news.ycombinator.com/item?id=1');
});

test.after(() => {
  dbModule.getDb().close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
