import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function createActivationCode() {
  const raw = randomBytes(10).toString('hex').toUpperCase();
  return `JH-${raw.slice(0, 5)}-${raw.slice(5, 10)}-${raw.slice(10, 15)}-${raw.slice(15, 20)}`;
}

export function normalizeActivationCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function signAccessToken(payload, secret, now = Date.now(), ttlMs = 30 * 24 * 60 * 60_000) {
  if (!secret || secret.length < 24) throw new Error('代理签名密钥至少需要 24 个字符');
  const body = encode({ ...payload, iat: now, exp: now + ttlMs });
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyAccessToken(token, secret, now = Date.now()) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp <= now) return null;
    return payload;
  } catch { return null; }
}

export function dateKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function monthKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 7);
}

export function usageForLicense(store, licenseId, now = Date.now()) {
  store.usage ||= {};
  const usage = store.usage[licenseId] ||= { days: {}, months: {} };
  const day = usage.days[dateKey(now)] ||= { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const month = usage.months[monthKey(now)] ||= { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  return { usage, day, month };
}

export function quotaSnapshot(store, license, limits, now = Date.now()) {
  const { day, month } = usageForLicense(store, license.id, now);
  const dailyRequestLimit = Number(license.dailyRequestLimit || limits.dailyRequestLimit);
  const monthlyTokenLimit = Number(license.monthlyTokenLimit || limits.monthlyTokenLimit);
  return {
    date: dateKey(now),
    month: monthKey(now),
    requestsToday: day.requests,
    dailyRequestLimit,
    tokensThisMonth: month.totalTokens,
    monthlyTokenLimit,
    remainingRequests: Math.max(0, dailyRequestLimit - day.requests),
    remainingTokens: Math.max(0, monthlyTokenLimit - month.totalTokens)
  };
}

export function assertWithinQuota(store, license, limits, now = Date.now()) {
  const snapshot = quotaSnapshot(store, license, limits, now);
  if (snapshot.remainingRequests <= 0) {
    const error = new Error('今日 AI 对话额度已经用完');
    error.statusCode = 429; error.code = 'daily_request_limit'; error.quota = snapshot; throw error;
  }
  if (snapshot.remainingTokens <= 0) {
    const error = new Error('本月 Token 额度已经用完');
    error.statusCode = 429; error.code = 'monthly_token_limit'; error.quota = snapshot; throw error;
  }
  return snapshot;
}

export function recordUsage(store, licenseId, usage, now = Date.now()) {
  const { day, month } = usageForLicense(store, licenseId, now);
  const inputTokens = Math.max(0, Number(usage?.prompt_tokens || usage?.input_tokens || 0));
  const outputTokens = Math.max(0, Number(usage?.completion_tokens || usage?.output_tokens || 0));
  const totalTokens = Math.max(inputTokens + outputTokens, Number(usage?.total_tokens || 0));
  for (const bucket of [day, month]) {
    bucket.requests += 1;
    bucket.inputTokens += inputTokens;
    bucket.outputTokens += outputTokens;
    bucket.totalTokens += totalTokens;
  }
  return { inputTokens, outputTokens, totalTokens };
}
