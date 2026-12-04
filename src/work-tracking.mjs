export const DEFAULT_WORK_APPS = Object.freeze([
  'Obsidian', 'Visual Studio Code', 'Code', 'Xcode', 'Pages', 'Numbers',
  'Keynote', 'Microsoft Word', 'Microsoft Excel', 'Microsoft PowerPoint',
  'Adobe Photoshop', 'Adobe Illustrator', 'Figma', 'Preview', '预览', 'Zotero'
]);

export function ensureWorkTracking(state) {
  state.workTracking ||= {};
  const tracking = state.workTracking;
  tracking.enabled = tracking.enabled !== false;
  tracking.detectionSeconds = Math.max(60, Math.min(1800, Number(tracking.detectionSeconds || 180)));
  tracking.workApps = Array.isArray(tracking.workApps) && tracking.workApps.length ? tracking.workApps : [...DEFAULT_WORK_APPS];
  tracking.active = Boolean(tracking.active);
  tracking.paused = Boolean(tracking.paused);
  tracking.sessionSeconds = Math.max(0, Number(tracking.sessionSeconds || 0));
  tracking.sessionStartedAt = Number(tracking.sessionStartedAt || 0) || null;
  tracking.lastActiveAt = Number(tracking.lastActiveAt || 0) || null;
  tracking.candidateSeconds = Math.max(0, Number(tracking.candidateSeconds || 0));
  tracking.candidateStartedAt = Number(tracking.candidateStartedAt || 0) || null;
  tracking.candidateLastAt = Number(tracking.candidateLastAt || 0) || null;
  tracking.candidateApp = String(tracking.candidateApp || '');
  tracking.dismissUntil = Math.max(0, Number(tracking.dismissUntil || 0));
  tracking.prompt = tracking.prompt && typeof tracking.prompt === 'object' ? tracking.prompt : null;
  return tracking;
}

export function workActivityFromSample(tracking, sample) {
  const names = new Set((tracking.workApps || []).map((name) => String(name).trim().toLocaleLowerCase('zh-CN')).filter(Boolean));
  const matches = Object.entries(sample.apps || {})
    .filter(([name]) => names.has(String(name).trim().toLocaleLowerCase('zh-CN')))
    .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0));
  return { seconds: matches.reduce((sum, [, seconds]) => sum + Math.max(0, Number(seconds || 0)), 0), app: matches[0]?.[0] || '' };
}

export function processWorkActivitySample(state, sample, now = Date.now()) {
  const tracking = ensureWorkTracking(state);
  if (!tracking.enabled || (state.focus?.active && state.focus?.phase === 'work')) return { type: 'ignored' };
  const activeSeconds = Math.max(0, Number(sample.activeSeconds || 0));
  if (tracking.active) {
    if (activeSeconds > 0) {
      tracking.sessionSeconds += activeSeconds;
      tracking.lastActiveAt = now;
      return { type: 'recording', seconds: activeSeconds };
    }
    const record = tracking.sessionSeconds >= 60
      ? { seconds: tracking.sessionSeconds, startedAt: tracking.sessionStartedAt || now - tracking.sessionSeconds * 1000, endedAt: now, source: 'automatic' }
      : null;
    tracking.active = false;
    tracking.paused = true;
    tracking.sessionSeconds = 0;
    tracking.sessionStartedAt = null;
    tracking.lastActiveAt = null;
    tracking.prompt = null;
    return { type: 'auto_paused', record };
  }
  const work = workActivityFromSample(tracking, sample);
  if (tracking.paused && work.seconds > 0 && now >= tracking.dismissUntil && !tracking.prompt) {
    tracking.prompt = { mode: 'resume', app: work.app, detectedSeconds: work.seconds, createdAt: now };
    return { type: 'suggestion', prompt: tracking.prompt };
  }
  if (tracking.paused || now < tracking.dismissUntil || tracking.prompt) return { type: 'waiting' };
  if (work.seconds <= 0) {
    if (tracking.candidateLastAt && now - tracking.candidateLastAt > 120_000) {
      tracking.candidateSeconds = 0;
      tracking.candidateStartedAt = null;
      tracking.candidateApp = '';
    }
    return { type: 'waiting' };
  }
  if (!tracking.candidateStartedAt) tracking.candidateStartedAt = now - work.seconds * 1000;
  tracking.candidateSeconds += work.seconds;
  tracking.candidateLastAt = now;
  tracking.candidateApp = work.app || tracking.candidateApp;
  if (tracking.candidateSeconds >= tracking.detectionSeconds) {
    tracking.prompt = { mode: 'start', app: tracking.candidateApp, detectedSeconds: tracking.candidateSeconds, createdAt: now };
    return { type: 'suggestion', prompt: tracking.prompt };
  }
  return { type: 'candidate', seconds: tracking.candidateSeconds };
}

export function acceptWorkSuggestion(state, now = Date.now()) {
  const tracking = ensureWorkTracking(state);
  const prompt = tracking.prompt;
  if (!prompt) return { ok: false };
  tracking.active = true;
  tracking.paused = false;
  tracking.sessionSeconds = prompt.mode === 'start' ? Math.max(0, Number(prompt.detectedSeconds || 0)) : 0;
  tracking.sessionStartedAt = prompt.mode === 'start' ? (tracking.candidateStartedAt || now - tracking.sessionSeconds * 1000) : now;
  tracking.lastActiveAt = now;
  tracking.prompt = null;
  tracking.candidateSeconds = 0;
  tracking.candidateStartedAt = null;
  tracking.candidateLastAt = null;
  tracking.candidateApp = '';
  return { ok: true, mode: prompt.mode, app: prompt.app };
}

export function dismissWorkSuggestion(state, now = Date.now()) {
  const tracking = ensureWorkTracking(state);
  tracking.prompt = null;
  tracking.paused = false;
  tracking.candidateSeconds = 0;
  tracking.candidateStartedAt = null;
  tracking.candidateLastAt = null;
  tracking.candidateApp = '';
  tracking.dismissUntil = now + 2 * 60 * 60_000;
}

export function startManualWorkTracking(state, now = Date.now()) {
  const tracking = ensureWorkTracking(state);
  tracking.active = true;
  tracking.paused = false;
  tracking.prompt = null;
  tracking.sessionSeconds = 0;
  tracking.sessionStartedAt = now;
  tracking.lastActiveAt = now;
  return tracking;
}

export function stopWorkTracking(state, now = Date.now(), source = 'manual') {
  const tracking = ensureWorkTracking(state);
  const record = tracking.sessionSeconds >= 60
    ? { seconds: tracking.sessionSeconds, startedAt: tracking.sessionStartedAt || now - tracking.sessionSeconds * 1000, endedAt: now, source }
    : null;
  tracking.active = false;
  tracking.paused = false;
  tracking.prompt = null;
  tracking.sessionSeconds = 0;
  tracking.sessionStartedAt = null;
  tracking.lastActiveAt = null;
  return record;
}
