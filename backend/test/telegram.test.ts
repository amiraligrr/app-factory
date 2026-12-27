import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorizedTelegramUser, splitTelegramMessage } from '../src/telegram/bot.js';

test('only the configured owner in a private chat is authorized', () => {
  assert.equal(isAuthorizedTelegramUser('12345', 12345, 'private'), true);
  assert.equal(isAuthorizedTelegramUser('12345', '12345', 'private'), true);
  assert.equal(isAuthorizedTelegramUser('12345', 99999, 'private'), false);
  assert.equal(isAuthorizedTelegramUser('12345', 12345, 'group'), false);
  assert.equal(isAuthorizedTelegramUser('', 12345, 'private'), false);
});

test('long reports are split safely without exceeding the limit', () => {
  const text = `${'A'.repeat(3000)}\n${'B'.repeat(3000)}\n${'C'.repeat(3000)}`;
  const parts = splitTelegramMessage(text, 3800);
  assert.ok(parts.length >= 3);
  for (const part of parts) assert.ok(part.length <= 3800);
  assert.ok(parts.join('').includes('BBBB'));
});
