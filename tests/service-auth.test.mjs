import test from 'node:test';
import assert from 'node:assert/strict';
import { assertWithinQuota, createActivationCode, normalizeActivationCode, quotaSnapshot, recordUsage, sha256, signAccessToken, verifyAccessToken } from '../server/lib.mjs';

test('activation codes normalize and hash without storing plaintext', () => {
  const code = createActivationCode();
  assert.match(code, /^JH-[A-Z0-9-]+$/);
  const normalized = normalizeActivationCode(code.toLowerCase());
  assert.equal(normalized.startsWith('JH'), true);
  assert.equal(sha256(normalized).length, 64);
});

test('access tokens reject tampering and expiration', () => {
  const secret = 'a-long-test-signing-secret-for-jinghai';
  const token = signAccessToken({ licenseId: 'license-1', deviceId: 'device-1' }, secret, 1000, 5000);
  assert.equal(verifyAccessToken(token, secret, 2000).licenseId, 'license-1');
  assert.equal(verifyAccessToken(token + 'x', secret, 2000), null);
  assert.equal(verifyAccessToken(token, secret, 7000), null);
});

test('usage is counted per day and month and quota is enforced', () => {
  const store = { licenses: [], usage: {} };
  const license = { id: 'license-1' };
  const limits = { dailyRequestLimit: 2, monthlyTokenLimit: 100 };
  recordUsage(store, license.id, { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }, Date.UTC(2026, 8, 28));
  const snapshot = quotaSnapshot(store, license, limits, Date.UTC(2026, 8, 28));
  assert.equal(snapshot.requestsToday, 1);
  assert.equal(snapshot.tokensThisMonth, 30);
  assert.doesNotThrow(() => assertWithinQuota(store, license, limits, Date.UTC(2026, 8, 28)));
  recordUsage(store, license.id, { prompt_tokens: 50, completion_tokens: 30, total_tokens: 80 }, Date.UTC(2026, 8, 28));
  assert.throws(() => assertWithinQuota(store, license, limits, Date.UTC(2026, 8, 28)), /额度/);
});
