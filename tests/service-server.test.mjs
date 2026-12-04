import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeActivationCode, sha256 } from '../server/lib.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('activation, mock streaming and quota reporting work end to end', { timeout: 15000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jinghai-service-'));
  const storePath = path.join(directory, 'runtime.json');
  const activationCode = 'JH-TEST1-TEST2-TEST3-TEST4';
  await fs.writeFile(storePath, JSON.stringify({
    version: 1,
    licenses: [{
      id: 'license-test',
      codeHash: sha256(normalizeActivationCode(activationCode)),
      label: '自动测试设备',
      createdAt: Date.now(),
      expiresAt: null,
      revoked: false,
      maxDevices: 1,
      devices: []
    }],
    usage: {}
  }));

  const port = 18787;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      JINGHAI_STORE_PATH: storePath,
      PROXY_SIGNING_SECRET: 'integration-test-secret-at-least-24',
      DEEPSEEK_MOCK: '1',
      DAILY_REQUEST_LIMIT: '3',
      MONTHLY_TOKEN_LIMIT: '1000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await fs.rm(directory, { recursive: true, force: true });
  });

  let healthy = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      healthy = response.ok;
      if (healthy) break;
    } catch {}
    await wait(100);
  }
  assert.equal(healthy, true);

  const activationResponse = await fetch(`http://127.0.0.1:${port}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: activationCode, deviceId: '12345678-1234-1234-1234-123456789abc' })
  });
  assert.equal(activationResponse.status, 200);
  const activation = await activationResponse.json();
  assert.ok(activation.token);

  const chatResponse = await fetch(`http://127.0.0.1:${port}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activation.token}` },
    body: JSON.stringify({ messages: [{ role: 'user', content: '测试' }] })
  });
  assert.equal(chatResponse.status, 200);
  const stream = await chatResponse.text();
  assert.match(stream, /代理测试成功/);
  assert.match(stream, /\[DONE\]/);

  const usageResponse = await fetch(`http://127.0.0.1:${port}/usage`, {
    headers: { Authorization: `Bearer ${activation.token}` }
  });
  assert.equal(usageResponse.status, 200);
  const usage = await usageResponse.json();
  assert.equal(usage.quota.requestsToday, 1);
  assert.equal(usage.quota.tokensThisMonth, 42);
  assert.equal(usage.quota.remainingRequests, 2);
});
