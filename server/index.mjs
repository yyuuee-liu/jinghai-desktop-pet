import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { assertWithinQuota, normalizeActivationCode, quotaSnapshot, recordUsage, sha256, signAccessToken, verifyAccessToken } from './lib.mjs';
import { loadStore, saveStore } from './store.mjs';

const port = Math.max(1, Number(process.env.PORT || 8787));
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const signingSecret = process.env.PROXY_SIGNING_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'jinghai-local-development-secret');
const deepseekKey = process.env.DEEPSEEK_API_KEY || '';
const deepseekEndpoint = process.env.DEEPSEEK_ENDPOINT || 'https://api.deepseek.com/chat/completions';
const deepseekModel = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const mockMode = process.env.DEEPSEEK_MOCK === '1';
const limits = {
  dailyRequestLimit: Math.max(1, Number(process.env.DAILY_REQUEST_LIMIT || 30)),
  monthlyTokenLimit: Math.max(1000, Number(process.env.MONTHLY_TOKEN_LIMIT || 500000))
};
if (!signingSecret || signingSecret.length < 24) throw new Error('请配置至少 24 字符的 PROXY_SIGNING_SECRET');
if (process.env.NODE_ENV === 'production' && !deepseekKey) throw new Error('生产环境必须配置 DEEPSEEK_API_KEY');

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

async function readBody(request, limit = 96 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) { const error = new Error('请求内容过大'); error.statusCode = 413; throw error; }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const error = new Error('请求 JSON 无效'); error.statusCode = 400; throw error; }
}

function bearer(request) {
  const value = String(request.headers.authorization || '');
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}

async function authorize(request, store) {
  const payload = verifyAccessToken(bearer(request), signingSecret);
  if (!payload) { const error = new Error('授权已失效，请重新激活'); error.statusCode = 401; throw error; }
  const license = store.licenses.find((item) => item.id === payload.licenseId && !item.revoked);
  if (!license || !license.devices?.includes(payload.deviceId)) {
    const error = new Error('设备授权不存在或已被撤销'); error.statusCode = 403; throw error;
  }
  return { payload, license };
}

function sanitizeMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 40) {
    const error = new Error('对话上下文数量无效'); error.statusCode = 400; throw error;
  }
  return messages.map((message) => {
    const role = ['system', 'user', 'assistant'].includes(message?.role) ? message.role : null;
    const content = String(message?.content || '');
    if (!role || !content || content.length > 12000) {
      const error = new Error('消息内容无效或过长'); error.statusCode = 400; throw error;
    }
    return { role, content };
  });
}

async function streamMock(response, license, store) {
  const text = '代理测试成功。真实发布时，这里会由 DeepSeek 返回角色对白。';
  for (const part of text.match(/.{1,6}/gu) || []) {
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part }, finish_reason: null }] })}\n\n`);
  }
  const usage = { prompt_tokens: 24, completion_tokens: 18, total_tokens: 42 };
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '' }, finish_reason: 'stop' }], usage })}\n\n`);
  response.write('data: [DONE]\n\n');
  recordUsage(store, license.id, usage);
  await saveStore(store);
}

async function proxyChat(request, response, store, license) {
  assertWithinQuota(store, license, limits);
  const body = await readBody(request);
  const messages = sanitizeMessages(body.messages);
  if (!mockMode && !deepseekKey) throw Object.assign(new Error('代理尚未配置 DeepSeek API Key'), { statusCode: 503 });
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  if (mockMode) return streamMock(response, license, store);
  const upstream = await fetch(deepseekEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deepseekKey}` },
    body: JSON.stringify({
      model: deepseekModel,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: Math.min(1000, Math.max(64, Number(body.maxTokens || 600))),
      temperature: 0.8
    })
  });
  if (!upstream.ok || !upstream.body) {
    const message = await upstream.text().catch(() => '');
    throw Object.assign(new Error(`DeepSeek 请求失败（${upstream.status}）${message ? '：' + message.slice(0, 160) : ''}`), { statusCode: 502 });
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let usage = null;
  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value || new Uint8Array(), { stream: !done });
    const frames = pending.split(/\r?\n\r?\n/);
    pending = frames.pop() || '';
    for (const frame of frames) {
      for (const line of frame.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') {
          try { usage ||= JSON.parse(data).usage || null; } catch { /* pass through malformed upstream frame */ }
        }
      }
      response.write(frame + '\n\n');
    }
    if (done) break;
  }
  if (pending) response.write(pending + '\n\n');
  response.end();
  recordUsage(store, license.id, usage || {});
  await saveStore(store);
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/health') return sendJson(response, 200, { ok: true, model: deepseekModel, mockMode });
    const store = await loadStore();
    if (request.method === 'POST' && url.pathname === '/activate') {
      const body = await readBody(request, 16 * 1024);
      const normalizedCode = normalizeActivationCode(body.code);
      const deviceId = String(body.deviceId || '');
      if (!/^[a-f0-9-]{20,80}$/i.test(deviceId)) return sendJson(response, 400, { error: '设备 ID 无效', code: 'invalid_device' });
      const license = store.licenses.find((item) => item.codeHash === sha256(normalizedCode));
      if (!license || license.revoked || (license.expiresAt && license.expiresAt < Date.now())) {
        return sendJson(response, 403, { error: '激活码无效或已失效', code: 'invalid_code' });
      }
      license.devices ||= [];
      if (!license.devices.includes(deviceId) && license.devices.length >= Number(license.maxDevices || 1)) {
        return sendJson(response, 403, { error: '这个激活码已经绑定其他设备', code: 'device_limit' });
      }
      if (!license.devices.includes(deviceId)) license.devices.push(deviceId);
      license.lastActivatedAt = Date.now();
      await saveStore(store);
      const token = signAccessToken({ licenseId: license.id, deviceId, tokenId: randomUUID() }, signingSecret);
      return sendJson(response, 200, { token, license: { id: license.id, label: license.label }, quota: quotaSnapshot(store, license, limits) });
    }
    if (request.method === 'GET' && url.pathname === '/usage') {
      const { license } = await authorize(request, store);
      return sendJson(response, 200, { license: { id: license.id, label: license.label }, quota: quotaSnapshot(store, license, limits) });
    }
    if (request.method === 'POST' && url.pathname === '/chat/stream') {
      const { license } = await authorize(request, store);
      await proxyChat(request, response, store, license);
      if (!response.writableEnded) response.end();
      return;
    }
    sendJson(response, 404, { error: '接口不存在', code: 'not_found' });
  } catch (error) {
    if (response.headersSent) {
      if (!response.writableEnded) response.end();
      console.error(error);
      return;
    }
    sendJson(response, Number(error.statusCode || 500), { error: error.message || '服务器错误', code: error.code || 'server_error', quota: error.quota || null });
  }
});
server.listen(port, host, () => console.log(`镜海代理服务已启动：http://${host}:${port}`));
