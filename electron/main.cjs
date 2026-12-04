const { app, BrowserWindow, Tray, Menu, ipcMain, shell, clipboard, safeStorage, powerMonitor, nativeImage, globalShortcut, screen, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

app.setPath('userData', path.join(app.getPath('appData'), 'jinghai-oc-companion'));
app.setName('镜海桌宠');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

let mainWindow;
let workshopWindow;
let todoWidgetWindow;
let tray;
let quitting = false;
let cardOpen = false;
let activityProcess;
let activityPermissionGranted = false;
let loreCache;
let archiveCache;
let releaseConfigCache;
let localProxyProcess;
let latestTodoSnapshot = null;

const STATE_VERSION = 25;

function statePath() {
  return path.join(app.getPath('userData'), 'companion-state.json');
}

function modelPath() {
  return path.join(app.getPath('userData'), 'model-config.json');
}

function windowLayoutPath() {
  return path.join(app.getPath('userData'), 'window-layout.json');
}

function todoWidgetLayoutPath() {
  return path.join(app.getPath('userData'), 'todo-widget-layout.json');
}

function serviceAuthPath() {
  return path.join(app.getPath('userData'), 'service-auth.json');
}

function releaseConfigPath() {
  return path.join(__dirname, '..', 'release-config.json');
}

function backupDirectory() {
  return path.join(app.getPath('userData'), 'backups');
}

function backupFileName(kind, now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  return `${kind}-${stamp}.json`;
}

function backupPayload(state, kind = 'manual', now = Date.now()) {
  return { format: 'jinghai-companion-backup', version: 1, kind, exportedAt: now, state: { ...state, schemaVersion: STATE_VERSION } };
}

async function backupFiles(kind = '') {
  try {
    const entries = await fs.readdir(backupDirectory(), { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || (kind && !entry.name.startsWith(`${kind}-`))) continue;
      const file = path.join(backupDirectory(), entry.name);
      const stats = await fs.stat(file);
      files.push({ file, name: entry.name, modifiedAt: stats.mtimeMs, size: stats.size });
    }
    return files.sort((a, b) => b.modifiedAt - a.modifiedAt);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function writeBackup(state, kind = 'manual', now = Date.now()) {
  if (!state || typeof state !== 'object') throw new Error('没有可备份的数据');
  const file = path.join(backupDirectory(), backupFileName(kind, now));
  await writeJson(file, backupPayload(state, kind, now));
  if (kind === 'automatic') {
    const oldFiles = (await backupFiles('automatic')).slice(10);
    for (const old of oldFiles) await fs.unlink(old.file).catch(() => {});
  }
  return { name: path.basename(file), savedAt: now };
}

async function maybeWriteAutomaticBackup(state, now = Date.now()) {
  const latest = (await backupFiles('automatic'))[0];
  if (latest && now - latest.modifiedAt < 6 * 60 * 60_000) return null;
  return writeBackup(state, 'automatic', now);
}

function stateFromBackup(payload) {
  if (payload?.format === 'jinghai-companion-backup' && payload.state && typeof payload.state === 'object') return payload.state;
  if (payload && typeof payload === 'object' && Array.isArray(payload.characters)) return payload;
  throw new Error('这不是有效的镜海桌宠备份');
}

async function loadLoreDatabase() {
  if (loreCache) return loreCache;
  const file = path.join(__dirname, '..', '镜海角色剧情资料库_v1.json');
  const raw = await readJson(file, null);
  if (!raw || !Array.isArray(raw.events) || !raw.runtime_defaults) return null;
  loreCache = {
    schema_version: raw.schema_version,
    package_id: raw.package_id,
    display_name: raw.display_name,
    runtime_defaults: raw.runtime_defaults,
    hard_rules: raw.hard_rules || [],
    worldlines: raw.worldlines || {},
    characters: raw.characters || {},
    fixed_relationships: raw.fixed_relationships || [],
    events: raw.events
  };
  return loreCache;
}

async function loadCharacterArchive() {
  if (archiveCache) return archiveCache;
  const file = path.join(__dirname, '..', '镜海人物档案_v1.json');
  const raw = await readJson(file, null);
  if (!raw || raw.schema_version !== 1 || !Array.isArray(raw.characters)) {
    return { schema_version: 1, package_id: 'jinghai_character_archive', characters: [] };
  }
  archiveCache = raw;
  return archiveCache;
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error);
    return fallback;
  }
}

async function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

function defaultModelConfig() {
  return {
    version: 2,
    activeProviderId: 'openai',
    profiles: [
      { id: 'openai', label: 'OpenAI', protocol: 'responses', endpoint: 'https://api.openai.com/v1', model: 'gpt-5.6-luna', encryptedKey: '' },
      { id: 'deepseek', label: 'DeepSeek', protocol: 'chat-completions', endpoint: 'https://api.deepseek.com', model: 'deepseek-v4-flash', encryptedKey: '' },
      { id: 'custom', label: '自定义兼容服务', protocol: 'chat-completions', endpoint: '', model: '', encryptedKey: '' }
    ]
  };
}

async function loadModelConfig() {
  const raw = await readJson(modelPath(), null);
  const base = defaultModelConfig();
  if (!raw) return base;
  if (Array.isArray(raw.profiles)) {
    const profiles = base.profiles.map((preset) => ({ ...preset, ...(raw.profiles.find((item) => item.id === preset.id) || {}) }));
    for (const profile of raw.profiles) if (!profiles.some((item) => item.id === profile.id)) profiles.push(profile);
    return { version: 2, activeProviderId: raw.activeProviderId || 'openai', profiles };
  }
  if (raw.endpoint || raw.model || raw.encryptedKey) {
    const custom = base.profiles.find((item) => item.id === 'custom');
    Object.assign(custom, { endpoint: raw.endpoint || '', model: raw.model || '', encryptedKey: raw.encryptedKey || '' });
    base.activeProviderId = 'custom';
  }
  return base;
}

function publicModelConfig(config) {
  return {
    activeProviderId: config.activeProviderId,
    profiles: config.profiles.map(({ encryptedKey, ...profile }) => ({ ...profile, configured: Boolean(profile.endpoint && profile.model && encryptedKey) }))
  };
}

async function loadReleaseConfig() {
  if (releaseConfigCache) return releaseConfigCache;
  const raw = await readJson(releaseConfigPath(), {});
  const proxyUrl = String(raw.proxyUrl || '').replace(/\/$/, '');
  if (proxyUrl && !/^https:\/\//i.test(proxyUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(proxyUrl)) {
    throw new Error('发布代理地址必须使用 HTTPS，或指向本机开发服务');
  }
  releaseConfigCache = {
    version: 1,
    requireActivation: Boolean(raw.requireActivation),
    proxyUrl,
    allowDirectProviderSettings: raw.allowDirectProviderSettings !== false
  };
  return releaseConfigCache;
}

async function localProxyHealthy(proxyUrl) {
  try {
    const response = await fetch(proxyUrl + '/health', { signal: AbortSignal.timeout(700) });
    return response.ok;
  } catch { return false; }
}

async function startLocalProxyIfNeeded() {
  const config = await loadReleaseConfig();
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(config.proxyUrl)) return false;
  if (await localProxyHealthy(config.proxyUrl)) return true;
  const projectDirectory = path.join(__dirname, '..');
  const serverEntry = path.join(projectDirectory, 'server', 'index.mjs');
  const envFile = path.join(projectDirectory, 'server', '.env.local');
  try { await fs.access(serverEntry); } catch { return false; }
  localProxyProcess = spawn(process.execPath, ['--env-file-if-exists=' + envFile, serverEntry], {
    cwd: projectDirectory,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'ignore'
  });
  localProxyProcess.once('error', (error) => { console.error('Local proxy failed to start', error); localProxyProcess = undefined; });
  localProxyProcess.once('exit', () => { localProxyProcess = undefined; });
  for (let attempt = 0; attempt < 25; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (await localProxyHealthy(config.proxyUrl)) return true;
  }
  return false;
}

async function loadServiceAuth() {
  const stored = await readJson(serviceAuthPath(), {});
  const deviceId = /^[a-f0-9-]{20,80}$/i.test(stored.deviceId || '') ? stored.deviceId : randomUUID();
  let token = '';
  if (stored.encryptedToken && safeStorage.isEncryptionAvailable()) {
    try { token = safeStorage.decryptString(Buffer.from(stored.encryptedToken, 'base64')); } catch { token = ''; }
  }
  if (deviceId !== stored.deviceId) await writeJson(serviceAuthPath(), { ...stored, deviceId });
  return { ...stored, deviceId, token };
}

async function saveServiceToken(auth, token, license) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法保存激活凭证');
  await writeJson(serviceAuthPath(), {
    version: 1,
    deviceId: auth.deviceId,
    encryptedToken: safeStorage.encryptString(token).toString('base64'),
    license,
    activatedAt: Date.now()
  });
}

async function serviceStatus() {
  const [config, auth] = await Promise.all([loadReleaseConfig(), loadServiceAuth()]);
  return {
    required: config.requireActivation,
    active: Boolean(auth.token),
    proxyConfigured: Boolean(config.proxyUrl),
    allowDirectProviderSettings: config.allowDirectProviderSettings,
    deviceId: auth.deviceId,
    license: auth.license || null
  };
}

async function activateService(code) {
  const [config, auth] = await Promise.all([loadReleaseConfig(), loadServiceAuth()]);
  if (!config.proxyUrl) throw new Error('发布服务地址尚未配置');
  const response = await fetch(`${config.proxyUrl}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: String(code || '').trim(), deviceId: auth.deviceId })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.token) throw new Error(payload.error || `激活失败（${response.status}）`);
  await saveServiceToken(auth, payload.token, payload.license || null);
  return { ...(await serviceStatus()), quota: payload.quota || null };
}

async function serviceUsage() {
  const [config, auth] = await Promise.all([loadReleaseConfig(), loadServiceAuth()]);
  if (!config.proxyUrl || !auth.token) throw new Error('尚未激活发布服务');
  const response = await fetch(`${config.proxyUrl}/usage`, { headers: { Authorization: `Bearer ${auth.token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `无法读取额度（${response.status}）`);
  return payload;
}

async function streamProxyChat(request, sendDelta) {
  const [config, auth] = await Promise.all([loadReleaseConfig(), loadServiceAuth()]);
  if (!config.proxyUrl || !auth.token) return null;
  const response = await fetch(`${config.proxyUrl}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
    body: JSON.stringify({ messages: request.messages, maxTokens: 600 })
  });
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `代理请求失败（${response.status}）`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let usage = null;
  const consumeFrame = (frame) => {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
    if (!data || data === '[DONE]') return;
    try {
      const payload = JSON.parse(data);
      usage ||= payload.usage || null;
      const delta = streamDelta(payload, false);
      if (delta) { fullText += delta; sendDelta(delta); }
    } catch { /* Ignore non-JSON keep-alive frames. */ }
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';
    for (const frame of frames) consumeFrame(frame);
    if (done) break;
  }
  if (buffer.trim()) consumeFrame(buffer);
  return { offline: false, providerId: 'jinghai-proxy', text: fullText, usage };
}

function validateModelEndpoint(endpoint) {
  if (endpoint && !/^https:\/\//i.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(endpoint)) {
    throw new Error('模型地址必须使用 HTTPS，或指向本机服务');
  }
}

function endpointFor(base, suffix) {
  const normalized = base.replace(/\/$/, '');
  return normalized.endsWith(suffix) ? normalized : `${normalized}${suffix}`;
}

function responseText(payload) {
  if (typeof payload.output_text === 'string') return payload.output_text;
  for (const item of payload.output || []) {
    for (const content of item.content || []) if (content.type === 'output_text' && content.text) return content.text;
  }
  return '';
}

function streamDelta(payload, isResponses) {
  if (!payload || typeof payload !== 'object') return '';
  if (isResponses) {
    if (payload.type === 'response.output_text.delta' && typeof payload.delta === 'string') return payload.delta;
    if (typeof payload.delta === 'string' && /output_text/.test(String(payload.type || ''))) return payload.delta;
    return '';
  }
  const content = payload.choices?.[0]?.delta?.content;
  return typeof content === 'string' ? content : '';
}

function startActivityMonitor() {
  if (activityProcess) return { running: true, permissionGranted: activityPermissionGranted };
  const binary = path.join(__dirname, '..', 'native', 'bin', 'activity-monitor');
  activityProcess = spawn(binary, [], { stdio: ['ignore', 'pipe', 'pipe'] });
  let pending = '';
  activityProcess.stdout.setEncoding('utf8');
  activityProcess.stdout.on('data', (chunk) => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop() || '';
    for (const line of lines) {
      try {
        const sample = JSON.parse(line);
        activityPermissionGranted = Boolean(sample.accessibilityGranted);
        mainWindow?.webContents.send('activity-monitor:sample', sample);
      } catch { /* Ignore non-JSON helper output. */ }
    }
  });
  activityProcess.on('exit', () => { activityProcess = undefined; });
  activityProcess.on('error', (error) => {
    mainWindow?.webContents.send('activity-monitor:sample', { error: error.message, accessibilityGranted: false });
    activityProcess = undefined;
  });
  return { running: true, permissionGranted: activityPermissionGranted };
}

function clampPetPosition(x, y, width = 260, height = 440) {
  const display = screen.getDisplayMatching({ x: Math.round(x), y: Math.round(y), width, height });
  const area = display.workArea;
  return {
    x: Math.max(area.x, Math.min(area.x + area.width - width, Math.round(x))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, Math.round(y))),
    area
  };
}

async function saveAndSnapWindowPosition() {
  if (!mainWindow) return null;
  const [currentX, currentY] = mainWindow.getPosition();
  const petX = cardOpen ? currentX + 340 : currentX;
  const petY = cardOpen ? currentY + 120 : currentY;
  const clamped = clampPetPosition(petX, petY);
  const threshold = 24;
  let x = clamped.x;
  let y = clamped.y;
  const right = clamped.area.x + clamped.area.width - 260;
  const bottom = clamped.area.y + clamped.area.height - 440;
  if (Math.abs(x - clamped.area.x) <= threshold) x = clamped.area.x;
  if (Math.abs(x - right) <= threshold) x = right;
  if (Math.abs(y - clamped.area.y) <= threshold) y = clamped.area.y;
  if (Math.abs(y - bottom) <= threshold) y = bottom;
  if (cardOpen) mainWindow.setBounds({ x: x - 340, y: y - 120, width: 600, height: 560 }, true);
  else mainWindow.setBounds({ x, y, width: 260, height: 440 }, true);
  await writeJson(windowLayoutPath(), { version: 1, x, y, savedAt: Date.now() });
  return { x, y };
}

function clampTodoWidgetPosition(x, y, width = 340, height = 470) {
  const display = screen.getDisplayMatching({ x: Math.round(x), y: Math.round(y), width, height });
  const area = display.workArea;
  return {
    x: Math.max(area.x, Math.min(area.x + area.width - width, Math.round(x))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, Math.round(y)))
  };
}

async function saveTodoWidgetLayout(visible = todoWidgetWindow?.isVisible() || false) {
  if (!todoWidgetWindow || todoWidgetWindow.isDestroyed()) return;
  const [x, y] = todoWidgetWindow.getPosition();
  const [width, height] = todoWidgetWindow.getSize();
  await writeJson(todoWidgetLayoutPath(), { version: 1, x, y, width, height, visible: Boolean(visible), savedAt: Date.now() });
}

function broadcastTodos(todos = latestTodoSnapshot || []) {
  for (const target of [mainWindow, todoWidgetWindow]) {
    if (target && !target.isDestroyed()) target.webContents.send('todo-widget:todos', todos);
  }
}

function cleanWidgetTodoTitle(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
}

function cleanWidgetSubtaskTitle(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
}

function cleanWidgetTodoDue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

async function loadWidgetTodos() {
  if (latestTodoSnapshot !== null) return latestTodoSnapshot;
  const stored = await readJson(statePath(), null);
  latestTodoSnapshot = Array.isArray(stored?.todos) ? stored.todos : [];
  return latestTodoSnapshot;
}

async function mutateWidgetTodos(action) {
  const stored = await readJson(statePath(), null) || {};
  const todos = Array.isArray(latestTodoSnapshot) ? structuredClone(latestTodoSnapshot) : (Array.isArray(stored.todos) ? stored.todos : []);
  const type = String(action?.type || '');
  const id = String(action?.id || '');
  if (type === 'create') {
    const title = cleanWidgetTodoTitle(action.title);
    if (!title) throw new Error('待办内容不能为空');
    todos.unshift({ id: randomUUID(), title, dueAt: cleanWidgetTodoDue(action.dueAt), lastRemindedAt: 0, completed: false, createdAt: Date.now(), completedAt: null });
  } else if (type === 'toggle') {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('待办不存在或已被删除');
    todo.completed = !todo.completed;
    todo.completedAt = todo.completed ? Date.now() : null;
  } else if (type === 'delete') {
    const index = todos.findIndex((item) => item.id === id);
    if (index < 0) throw new Error('待办不存在或已被删除');
    todos.splice(index, 1);
  } else if (type === 'update') {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('待办不存在或已被删除');
    const title = cleanWidgetTodoTitle(action.title);
    if (!title) throw new Error('待办内容不能为空');
    todo.title = title;
    todo.dueAt = cleanWidgetTodoDue(action.dueAt);
  } else if (type === 'create-subtask') {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('待办不存在或已被删除');
    const title = cleanWidgetSubtaskTitle(action.title);
    if (!title) throw new Error('小待办内容不能为空');
    todo.subtasks = Array.isArray(todo.subtasks) ? todo.subtasks : [];
    todo.subtasks.push({ id: randomUUID(), title, completed: false, createdAt: Date.now(), completedAt: null });
  } else if (type === 'toggle-subtask') {
    const todo = todos.find((item) => item.id === id);
    const subtask = todo?.subtasks?.find((item) => item.id === String(action.subtaskId || ''));
    if (!subtask) throw new Error('小待办不存在或已被删除');
    subtask.completed = !subtask.completed;
    subtask.completedAt = subtask.completed ? Date.now() : null;
  } else if (type === 'update-subtask') {
    const todo = todos.find((item) => item.id === id);
    const subtask = todo?.subtasks?.find((item) => item.id === String(action.subtaskId || ''));
    if (!subtask) throw new Error('小待办不存在或已被删除');
    const title = cleanWidgetSubtaskTitle(action.title);
    if (!title) throw new Error('小待办内容不能为空');
    subtask.title = title;
  } else if (type === 'delete-subtask') {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('待办不存在或已被删除');
    const index = (todo.subtasks || []).findIndex((item) => item.id === String(action.subtaskId || ''));
    if (index < 0) throw new Error('小待办不存在或已被删除');
    todo.subtasks.splice(index, 1);
  } else {
    throw new Error('未知的待办操作');
  }
  latestTodoSnapshot = todos;
  await writeJson(statePath(), { ...stored, todos, schemaVersion: STATE_VERSION, lastSavedAt: Date.now() });
  broadcastTodos(todos);
  return todos;
}

async function createTodoWidget() {
  if (todoWidgetWindow && !todoWidgetWindow.isDestroyed()) return todoWidgetWindow;
  const saved = await readJson(todoWidgetLayoutPath(), null);
  const width = Math.max(280, Math.min(520, Number(saved?.width) || 340));
  const height = Math.max(300, Math.min(760, Number(saved?.height) || 470));
  const display = screen.getPrimaryDisplay().workArea;
  const position = Number.isFinite(saved?.x) && Number.isFinite(saved?.y)
    ? clampTodoWidgetPosition(saved.x, saved.y, width, height)
    : { x: display.x + display.width - width - 28, y: display.y + 72 };
  todoWidgetWindow = new BrowserWindow({
    width,
    height,
    x: position.x,
    y: position.y,
    minWidth: 280,
    minHeight: 300,
    transparent: true,
    frame: false,
    resizable: true,
    alwaysOnTop: false,
    type: 'normal',
    skipTaskbar: true,
    hasShadow: true,
    title: '镜海待办清单',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  todoWidgetWindow.loadFile(path.join(__dirname, '..', 'src', 'todo-widget.html'));
  todoWidgetWindow.once('ready-to-show', () => {
    todoWidgetWindow?.showInactive();
    if (latestTodoSnapshot) broadcastTodos(latestTodoSnapshot);
  });
  let layoutTimer;
  const scheduleLayoutSave = () => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => saveTodoWidgetLayout().catch((error) => console.error('Todo widget layout failed', error)), 250);
  };
  todoWidgetWindow.on('move', scheduleLayoutSave);
  todoWidgetWindow.on('resize', scheduleLayoutSave);
  todoWidgetWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      hideTodoWidget();
    }
  });
  todoWidgetWindow.on('closed', () => { todoWidgetWindow = null; });
  return todoWidgetWindow;
}

async function showTodoWidget() {
  const widget = await createTodoWidget();
  if (!widget.isVisible()) widget.showInactive();
  saveTodoWidgetLayout(true).catch((error) => console.error('Todo widget layout failed', error));
  return true;
}

function hideTodoWidget() {
  saveTodoWidgetLayout(false).catch((error) => console.error('Todo widget layout failed', error));
  todoWidgetWindow?.hide();
  return true;
}

async function toggleTodoWidget() {
  if (todoWidgetWindow && !todoWidgetWindow.isDestroyed() && todoWidgetWindow.isVisible()) return hideTodoWidget();
  return showTodoWidget();
}

async function createWindow() {
  const savedLayout = await readJson(windowLayoutPath(), null);
  const savedPosition = Number.isFinite(savedLayout?.x) && Number.isFinite(savedLayout?.y)
    ? clampPetPosition(savedLayout.x, savedLayout.y)
    : null;
  mainWindow = new BrowserWindow({
    width: 260,
    height: 440,
    ...(savedPosition ? { x: savedPosition.x, y: savedPosition.y } : {}),
    minWidth: 240,
    minHeight: 400,
    transparent: true,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    title: '镜海 OC 桌宠',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function showCharacterWorkshop() {
  if (workshopWindow && !workshopWindow.isDestroyed()) {
    if (workshopWindow.isMinimized()) workshopWindow.restore();
    workshopWindow.show();
    workshopWindow.focus();
    return;
  }
  workshopWindow = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 820,
    minHeight: 620,
    title: '镜海角色工坊',
    backgroundColor: '#11131a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  workshopWindow.loadFile(path.join(__dirname, '..', 'src', 'workshop.html'));
  workshopWindow.once('ready-to-show', () => workshopWindow?.show());
  workshopWindow.on('closed', () => { workshopWindow = null; });
}

async function createCustomCharacter(payload) {
  const name = String(payload?.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  const id = String(payload?.id || '').trim();
  if (!name) throw new Error('请填写角色名字');
  if (!/^custom_[a-z0-9_-]{6,32}$/i.test(id)) throw new Error('角色 ID 无效');
  const savedState = await readJson(statePath(), null);
  if ((savedState?.characters || []).some((character) => character.id === id)) throw new Error('这个角色 ID 已经存在');

  const bytes = payload?.portraitBytes;
  if (!bytes || Number(bytes.byteLength ?? bytes.length ?? 0) < 16) throw new Error('请上传角色立绘');
  if (Number(bytes.byteLength ?? bytes.length) > 15 * 1024 * 1024) throw new Error('立绘不能超过 15 MB');
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  const size = image.getSize();
  if (image.isEmpty() || !size.width || !size.height) throw new Error('无法读取这张立绘');
  if (size.width > 8000 || size.height > 8000) throw new Error('立绘尺寸过大，请控制在 8000 像素以内');

  const directory = path.join(app.getPath('userData'), 'custom-characters', id);
  const portraitPath = path.join(directory, 'portrait.png');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(portraitPath, image.toPNG());

  const cleanList = (value, limit = 8) => (Array.isArray(value) ? value : [])
    .map((item) => String(item || '').trim().slice(0, 120)).filter(Boolean).slice(0, limit);
  const gender = ['female', 'male', 'nonbinary', 'unspecified'].includes(payload.gender) ? payload.gender : 'unspecified';
  const pronoun = String(payload.pronoun || 'TA').trim().slice(0, 8) || 'TA';
  const background = String(payload.background || '').trim().slice(0, 4000);
  const speakingStyle = String(payload.speakingStyle || '').trim().slice(0, 1000);
  const userRelationship = String(payload.userRelationship || '刚刚认识的陪伴者').trim().slice(0, 200);
  const traits = cleanList(payload.traits, 10);
  if (!traits.length) throw new Error('请至少填写一个性格关键词');
  if (!speakingStyle) throw new Error('请填写说话方式');

  const character = {
    schemaVersion: 1,
    id,
    name,
    source: 'custom',
    gender,
    pronoun,
    heightCm: null,
    appearance: String(payload.appearance || '').trim().slice(0, 500),
    art: pathToFileURL(portraitPath).href,
    color: /^#[0-9a-f]{6}$/i.test(payload.color || '') ? payload.color : '#7186c9',
    accent: /^#[0-9a-f]{6}$/i.test(payload.accent || '') ? payload.accent : '#b9c8ff',
    avatar: name.slice(0, 2),
    persona: {
      traits,
      speakingStyle,
      userRelationship,
      boundaries: cleanList(payload.boundaries, 10).length ? cleanList(payload.boundaries, 10) : ['不诱导危险作息', '不羞辱用户', '不越权操作电脑', '不把推测写成共同记忆'],
      systemPrompt: `你是原创角色「${name}」。${background ? `角色背景：${background}` : ''}`,
      customPrompt: '',
      exampleDialogues: cleanList(payload.exampleDialogues, 12)
    },
    coachingPolicy: { hydrationMinutes: 60, sedentaryMinutes: 55, breakMinutes: 100, intensity: 'medium', followUp: true },
    animations: ['idle'],
    unlockRules: [{ trust: 10, reward: '解锁熟悉对白' }, { trust: 30, reward: '解锁主动关心' }, { trust: 60, reward: '解锁私人陪伴对白' }],
    relationships: []
  };
  await writeJson(path.join(directory, 'manifest.json'), character);
  mainWindow?.webContents.send('character-workshop:created', character);
  return character;
}

function createTray() {
  const art = nativeImage.createFromPath(path.join(__dirname, '..', 'src', 'assets', 'lan-qingqiu.png'));
  const icon = art.isEmpty() ? nativeImage.createEmpty() : art.resize({ width: 18, height: 18, quality: 'best' });
  tray = new Tray(icon);
  tray.setTitle('镜海');
  tray.setToolTip('镜海 OC 桌宠');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示桌宠  ⌘⇧J', click: showCompanion },
    { label: '显示桌面便签', click: () => { showTodoWidget(); } },
    { label: '隐藏桌宠', click: () => mainWindow.hide() },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', toggleCompanion);
}

function registerIpc() {
  ipcMain.handle('state:load', async () => {
    const stored = await readJson(statePath(), null);
    latestTodoSnapshot = Array.isArray(stored?.todos) ? stored.todos : [];
    return stored;
  });
  ipcMain.handle('lore:load', async () => loadLoreDatabase());
  ipcMain.handle('archive:load', async () => loadCharacterArchive());
  ipcMain.handle('service:status', async () => serviceStatus());
  ipcMain.handle('service:activate', async (_event, code) => activateService(code));
  ipcMain.handle('service:usage', async () => serviceUsage());
  ipcMain.handle('character-workshop:open', () => { showCharacterWorkshop(); return true; });
  ipcMain.handle('character-workshop:close', () => { workshopWindow?.close(); return true; });
  ipcMain.handle('character-workshop:create', async (_event, payload) => createCustomCharacter(payload));
  ipcMain.handle('state:save', async (_event, state) => {
    if (!state || typeof state !== 'object') throw new Error('Invalid state');
    const savedState = { ...state, todos: latestTodoSnapshot || state.todos || [], schemaVersion: STATE_VERSION, lastSavedAt: Date.now() };
    latestTodoSnapshot = Array.isArray(savedState.todos) ? savedState.todos : [];
    await writeJson(statePath(), savedState);
    await maybeWriteAutomaticBackup(savedState).catch((error) => console.error('Automatic backup failed', error));
    return true;
  });
  ipcMain.handle('todo-widget:load', () => loadWidgetTodos());
  ipcMain.handle('todo-widget:mutate', (_event, action) => mutateWidgetTodos(action));
  ipcMain.handle('todo-widget:show', () => showTodoWidget());
  ipcMain.handle('todo-widget:hide', () => hideTodoWidget());
  ipcMain.handle('todo-widget:toggle', () => toggleTodoWidget());
  ipcMain.handle('todos:publish', (_event, todos) => {
    latestTodoSnapshot = Array.isArray(todos) ? todos : [];
    broadcastTodos(latestTodoSnapshot);
    return true;
  });
  ipcMain.handle('state:backup-now', async (_event, state) => writeBackup(state, 'manual'));
  ipcMain.handle('state:backup-status', async () => {
    const files = await backupFiles();
    return { count: files.length, latestAt: files[0]?.modifiedAt || null, latestName: files[0]?.name || '' };
  });
  ipcMain.handle('state:backup-export', async (_event, state) => {
    const date = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出镜海桌宠备份', defaultPath: path.join(app.getPath('documents'), `镜海桌宠备份-${date}.json`),
      filters: [{ name: '镜海桌宠备份', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    await writeJson(result.filePath, backupPayload(state, 'export'));
    return { canceled: false, filePath: result.filePath };
  });
  ipcMain.handle('state:backup-import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择镜海桌宠备份', properties: ['openFile'], filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const payload = await readJson(result.filePaths[0], null);
    return { canceled: false, state: stateFromBackup(payload), filePath: result.filePaths[0] };
  });
  ipcMain.handle('state:backup-restore-latest', async () => {
    const latest = (await backupFiles())[0];
    if (!latest) throw new Error('还没有可恢复的本地备份');
    const payload = await readJson(latest.file, null);
    return { state: stateFromBackup(payload), name: latest.name, savedAt: latest.modifiedAt };
  });

  ipcMain.handle('model:save', async (_event, config) => {
    const id = String(config.id || '').trim();
    const endpoint = String(config.endpoint || '').trim();
    const model = String(config.model || '').trim();
    const apiKey = String(config.apiKey || '');
    const protocol = ['responses', 'chat-completions'].includes(config.protocol) ? config.protocol : 'chat-completions';
    if (!/^[a-z0-9_-]{2,40}$/i.test(id)) throw new Error('供应商 ID 无效');
    validateModelEndpoint(endpoint);
    const stored = await loadModelConfig();
    const existing = stored.profiles.find((item) => item.id === id);
    const encryptedKey = apiKey
      ? (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(apiKey).toString('base64') : '')
      : (existing?.encryptedKey || '');
    const profile = { id, label: String(config.label || existing?.label || id).slice(0, 40), protocol, endpoint, model, encryptedKey };
    const index = stored.profiles.findIndex((item) => item.id === id);
    if (index >= 0) stored.profiles[index] = profile;
    else stored.profiles.push(profile);
    stored.activeProviderId = id;
    await writeJson(modelPath(), stored);
    return publicModelConfig(stored);
  });

  ipcMain.handle('model:status', async () => {
    return publicModelConfig(await loadModelConfig());
  });
  ipcMain.handle('activity-monitor:start', () => startActivityMonitor());
  ipcMain.handle('activity-monitor:status', () => ({ running: Boolean(activityProcess), permissionGranted: activityPermissionGranted }));

  ipcMain.handle('chat:complete', async (_event, request) => {
    const config = await loadModelConfig();
    const profile = config.profiles.find((item) => item.id === config.activeProviderId);
    if (!profile?.endpoint || !profile.model || !profile.encryptedKey || !safeStorage.isEncryptionAvailable()) {
      return { offline: true };
    }
    const apiKey = safeStorage.decryptString(Buffer.from(profile.encryptedKey, 'base64'));
    const isResponses = profile.protocol === 'responses';
    const systemText = request.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n');
    const body = isResponses
      ? { model: profile.model, instructions: systemText, input: request.messages.filter((message) => message.role !== 'system').map((message) => ({ role: message.role, content: message.content })) }
      : { model: profile.model, messages: request.messages, temperature: 0.8 };
    const response = await fetch(endpointFor(profile.endpoint, isResponses ? '/responses' : '/chat/completions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`模型请求失败（${response.status}）`);
    const payload = await response.json();
    return { offline: false, providerId: profile.id, text: isResponses ? responseText(payload) : (payload.choices?.[0]?.message?.content || '') };
  });

  ipcMain.handle('chat:stream', async (event, request) => {
    const requestId = String(request.requestId || '');
    if (!/^[a-f0-9-]{20,50}$/i.test(requestId)) throw new Error('流式请求 ID 无效');
    const channel = `chat:stream:${requestId}`;
    const sendDelta = (text) => { if (text && !event.sender.isDestroyed()) event.sender.send(channel, { type: 'delta', text }); };
    const releaseConfig = await loadReleaseConfig();
    const config = await loadModelConfig();
    const profile = config.profiles.find((item) => item.id === config.activeProviderId);
    const hasDirectProvider = Boolean(profile?.endpoint && profile.model && profile.encryptedKey && safeStorage.isEncryptionAvailable());
    if (!hasDirectProvider) {
      const proxyResult = await streamProxyChat(request, sendDelta);
      if (proxyResult) return proxyResult;
      if (releaseConfig.requireActivation) return { offline: true, activationRequired: true };
      return { offline: true };
    }
    const apiKey = safeStorage.decryptString(Buffer.from(profile.encryptedKey, 'base64'));
    const isResponses = profile.protocol === 'responses';
    const systemText = request.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n');
    const body = isResponses
      ? { model: profile.model, instructions: systemText, input: request.messages.filter((message) => message.role !== 'system').map((message) => ({ role: message.role, content: message.content })), stream: true }
      : { model: profile.model, messages: request.messages, temperature: 0.8, stream: true };
    const response = await fetch(endpointFor(profile.endpoint, isResponses ? '/responses' : '/chat/completions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`模型请求失败（${response.status}）`);
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !response.body) {
      const payload = await response.json();
      const text = isResponses ? responseText(payload) : (payload.choices?.[0]?.message?.content || '');
      sendDelta(text);
      return { offline: false, providerId: profile.id, text };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    const consumeFrame = (frame) => {
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
      if (!data || data === '[DONE]') return;
      try {
        const delta = streamDelta(JSON.parse(data), isResponses);
        if (delta) { fullText += delta; sendDelta(delta); }
      } catch { /* Ignore keep-alive or non-JSON SSE frames. */ }
    };
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) consumeFrame(frame);
      if (done) break;
    }
    if (buffer.trim()) consumeFrame(buffer);
    return { offline: false, providerId: profile.id, text: fullText };
  });

  ipcMain.handle('desktop:execute', async (_event, action) => {
    if (!action || typeof action.kind !== 'string') throw new Error('Invalid action');
    if (action.kind === 'copy_text') {
      clipboard.writeText(String(action.text || '').slice(0, 10000));
      return { ok: true };
    }
    if (action.kind === 'open_url') {
      const url = new URL(String(action.url || ''));
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('仅允许打开网页链接');
      await shell.openExternal(url.toString());
      return { ok: true };
    }
    if (action.kind === 'open_folder') {
      const allowed = { documents: app.getPath('documents'), downloads: app.getPath('downloads'), home: app.getPath('home') };
      if (!allowed[action.folder]) throw new Error('文件夹不在白名单中');
      await shell.openPath(allowed[action.folder]);
      return { ok: true };
    }
    if (action.kind === 'launch_app') {
      const homeApplications = path.join(app.getPath('home'), 'Applications');
      const apps = process.platform === 'darwin' ? {
        finder: ['/System/Library/CoreServices/Finder.app'],
        chrome: ['/Applications/Google Chrome.app', path.join(homeApplications, 'Google Chrome.app')],
        obsidian: ['/Applications/Obsidian.app', path.join(homeApplications, 'Obsidian.app')],
        wechat: ['/Applications/WeChat.app', path.join(homeApplications, 'WeChat.app')]
      } : {};
      const candidates = apps[action.app];
      if (!candidates) throw new Error('应用不在白名单中');
      let target = null;
      for (const candidate of candidates) {
        try { await fs.access(candidate); target = candidate; break; } catch { /* try the next known install location */ }
      }
      if (!target) throw new Error('没有在“应用程序”文件夹中找到这个应用');
      const error = await shell.openPath(target);
      if (error) throw new Error(error);
      return { ok: true };
    }
    throw new Error('操作不在白名单中');
  });

  ipcMain.handle('window:card-open', (_event, open) => {
    if (!mainWindow) return;
    if (Boolean(open) === cardOpen) return;
    const [x, y] = mainWindow.getPosition();
    if (open) mainWindow.setBounds({ x: x - 340, y: y - 120, width: 600, height: 560 }, true);
    else mainWindow.setBounds({ x: x + 340, y: y + 120, width: 260, height: 440 }, true);
    cardOpen = Boolean(open);
  });
  ipcMain.on('window:set-click-through', (_event, ignore) => {
    if (!mainWindow) return;
    mainWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });
  ipcMain.on('window:move-by', (_event, delta) => {
    if (!mainWindow || !Number.isFinite(delta?.x) || !Number.isFinite(delta?.y)) return;
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(Math.round(x + Math.max(-80, Math.min(80, delta.x))), Math.round(y + Math.max(-80, Math.min(80, delta.y))));
  });
  ipcMain.handle('window:finish-move', async () => saveAndSnapWindowPosition());
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:close', () => mainWindow?.hide());
  ipcMain.handle('window:quit', () => {
    quitting = true;
    app.quit();
    return true;
  });
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  await startLocalProxyIfNeeded();
  registerIpc();
  await createWindow();
  const todoWidgetLayout = await readJson(todoWidgetLayoutPath(), null);
  if (todoWidgetLayout?.visible) await showTodoWidget();
  createTray();
  globalShortcut.register('CommandOrControl+Shift+J', toggleCompanion);
  if (process.platform === 'darwin' && app.dock) {
    const dockIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'src', 'assets', 'lan-qingqiu.png'));
    if (!dockIcon.isEmpty()) app.dock.setIcon(dockIcon);
    app.dock.setMenu(Menu.buildFromTemplate([
      { label: '显示桌宠', click: showCompanion },
      { label: '显示桌面便签', click: () => { showTodoWidget(); } },
      { label: '最小化桌宠', click: () => mainWindow?.minimize() }
    ]));
  }
  powerMonitor.on('suspend', () => mainWindow?.webContents.send('power:state', 'suspend'));
  powerMonitor.on('resume', () => mainWindow?.webContents.send('power:state', 'resume'));
  powerMonitor.on('lock-screen', () => mainWindow?.webContents.send('power:state', 'suspend'));
  powerMonitor.on('unlock-screen', () => mainWindow?.webContents.send('power:state', 'resume'));
  app.on('activate', showCompanion);
});

app.on('second-instance', showCompanion);

app.on('before-quit', () => { quitting = true; activityProcess?.kill(); localProxyProcess?.kill(); globalShortcut.unregisterAll(); });
app.on('window-all-closed', (event) => event.preventDefault());
function showCompanion() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.moveTop();
}

function toggleCompanion() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized() || !mainWindow.isVisible()) showCompanion();
  else mainWindow.minimize();
}
