import {
  ACTIVE_CHARACTER_LIMIT,
  BOND_DAILY_LIMIT,
  buildSystemPrompt,
  canonicalIdentityReply,
  createInitialState,
  deviceBondRequirement,
  dueTodoReminder,
  dueReminder,
  isQuietTime,
  localDateKey,
  markReminderSent,
  migrateState,
  normalizeCharacterRoster,
  offlineReply,
  recordActivity,
  redeemDeviceBond,
  renameUserProfile,
  rewardBondInteraction,
  scheduledCharacter,
  userRenamePrice,
  validateCharacterPackage
} from './core.mjs';
import { RoleStateMachine, autonomousActivity, fixedLine, trustStage } from './state-machine.mjs';
import { noteLoreActivity, recordLoreRecall, selectLoreRecall } from './lore-engine.mjs';
import { archiveCharacter, archiveEntry, archiveEntryIsUnlocked, archiveEntryIsUnread, markArchiveRead, syncArchiveUnlocks, validateCharacterArchive } from './character-archive.mjs';
import { ACHIEVEMENTS, ACHIEVEMENT_CATEGORIES, COLLECTIBLES, ensureProfileSystems, evaluateAchievements, profileSummary, purchaseCollectible } from './achievements.mjs';
import { GROUP_PRESETS, activeGroupRoom, addGroupMessage, buildGroupCharacterPrompt, effectiveGroupLifeLimit, emitDueGroupLife, ensureGroupChat, openGroupRoom, planGroupResponses, scheduleGroupLife } from './group-chat.mjs';
import { acceptWorkSuggestion, dismissWorkSuggestion, ensureWorkTracking, processWorkActivitySample, startManualWorkTracking, stopWorkTracking } from './work-tracking.mjs';
import { agendaSummary, groupCompletedTodosByDate, sortOpenTodos } from './todo-agenda.mjs';
import { clearPausedFocus, ensureFocusGuard, pauseFocus, resumeFocus } from './focus-guard.mjs';
import { startOfWeek, weeklySummary } from './weekly-review.mjs';

const api = window.desktopPet;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const activityNames = { idle: '安静待着', walk: '随意走动', sit: '坐下休息', read: '正在看文件', drink: '正在喝水', look: '看向你', sleepy: '有些困倦', work: '正在处理工作' };
const panelMeta = {
  chat: ['聊天', '与当前角色说话'],
  tasks: ['日程与生活', 'DDL、记录与番茄钟'],
  info: ['我的档案', '成就、统计、代币与收藏'],
  settings: ['设置', '模型、角色与桌宠外观']
};
const RELATION_LABELS = Object.freeze({ lovers: '爱侣', cousins: '亲属', comrades: '并肩伙伴', complex_allies: '复杂而可靠的盟友', senior_schoolmate: '师兄妹', friends: '朋友', colleagues: '同事', family: '亲人', mentor: '师徒', rivals: '竞争对手', trusted_allies: '可靠盟友', acquaintances: '一般认识' });
let state;
let modelConfig;
let agendaDate = localDateKey();
let usageCalendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let weekReviewAnchor = Date.now();
let machine = new RoleStateMachine();
let speechTimer;
let toastTimer;
let saveTimer;
let recentClicks = [];
let lastVisualState = '';
let motionTimer;
let selectedTodoDate = null;
let editingModelKeyFor = null;
let timerAudioContext;
let loreDatabase;
let archiveDatabase = { schema_version: 1, characters: [] };
let archiveDatabaseErrors = [];
let currentChatView = 'conversation';
let groupReplyPending = 0;
let groupResponseQueue = Promise.resolve();
let groupRoomScreen = 'list';
let renderedGroupPresetId = null;
const groupScrollState = new Map();
let currentArchiveEntryId = null;
let currentProfileView = 'overview';
let currentAchievementFilter = 'all';
let achievementAnnouncementsEnabled = false;
let pendingWindowAction = null;
let clickThroughIgnored = null;
let lastPointer = { x: -1, y: -1 };
let characterHitCanvas;
let characterHitContext;
let milestoneTimer;
let petDrag = null;
let usageMonitorRunning = false;
let serviceStatus = null;
let serviceUsage = null;

function activeCharacter() { return state.characters.find((item) => item.id === state.activeCharacterId) || state.characters[0]; }
function activeBond() { return state.bonds[state.activeCharacterId]; }

function activeRosterIds() {
  state.settings.enabledCharacterIds = normalizeCharacterRoster(
    state.characters,
    state.settings.enabledCharacterIds,
    state.activeCharacterId
  );
  return state.settings.enabledCharacterIds;
}

function baseCharacterArt(character = activeCharacter()) {
  return character?.art || './assets/lan-qingqiu.png';
}

function pointInElement(element, x, y) {
  if (!element || element.hidden) return false;
  const rect = element.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function refreshCharacterHitMap() {
  const image = $('#character-art');
  if (!image?.complete || !image.naturalWidth) return;
  characterHitCanvas ||= document.createElement('canvas');
  characterHitCanvas.width = 256;
  characterHitCanvas.height = 256;
  characterHitContext = characterHitCanvas.getContext('2d', { willReadFrequently: true });
  characterHitContext.clearRect(0, 0, 256, 256);
  characterHitContext.drawImage(image, 0, 0, 256, 256);
}

function pointHitsCharacterArt(x, y) {
  if (!characterHitContext || state?.settings?.positionLocked) return false;
  const image = $('#character-art');
  const rect = image.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
  const sourceRatio = image.naturalWidth / image.naturalHeight;
  const boxRatio = rect.width / rect.height;
  const width = sourceRatio > boxRatio ? rect.width : rect.height * sourceRatio;
  const height = sourceRatio > boxRatio ? rect.width / sourceRatio : rect.height;
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.top + (rect.height - height) / 2;
  if (x < left || x > left + width || y < top || y > top + height) return false;
  const pixelX = Math.max(0, Math.min(255, Math.floor(((x - left) / width) * 256)));
  const pixelY = Math.max(0, Math.min(255, Math.floor(((y - top) / height) * 256)));
  return characterHitContext.getImageData(pixelX, pixelY, 1, 1).data[3] > 20;
}

function shouldCapturePointer(x, y) {
  if (!$('#activation-dialog').hidden || !$('#window-action-dialog').hidden || !$('#usage-start-dialog').hidden) return true;
  if (!$('#work-detection-card').hidden && pointInElement($('#work-detection-card'), x, y)) return true;
  if (!$('#focus-recovery-card').hidden && pointInElement($('#focus-recovery-card'), x, y)) return true;
  if ($('#floating-card').classList.contains('open') && pointInElement($('#floating-card'), x, y)) return true;
  if (!$('#desktop-timer').hidden && pointInElement($('#desktop-timer'), x, y)) return true;
  if (pointInElement($('#hover-tools'), x, y)) return true;
  return pointHitsCharacterArt(x, y);
}

function updateClickThrough(x = lastPointer.x, y = lastPointer.y) {
  if (!api.setClickThrough || x < 0 || y < 0) return;
  const ignore = !shouldCapturePointer(x, y);
  if (ignore === clickThroughIgnored) return;
  clickThroughIgnored = ignore;
  api.setClickThrough(ignore);
}

function renderPositionLock() {
  const locked = Boolean(state.settings.positionLocked);
  document.body.classList.toggle('position-locked', locked);
  const button = $('#position-lock');
  button.classList.toggle('is-locked', locked);
  button.querySelector('span').textContent = locked ? '🔒' : '↔';
  button.querySelector('small').textContent = locked ? '已锁' : '锁定';
  button.title = locked ? '解除位置锁定' : '锁定桌宠位置并让立绘穿透点击';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function dateAtOffset(offset) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
}

function formatTodoDueBadge(value) {
  const date = new Date(value);
  return `DDL ${date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

function renderTodoDatePicker() {
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  $('#todo-date-options').innerHTML = Array.from({ length: 7 }, (_, offset) => {
    const date = dateAtOffset(offset);
    const key = localDateKey(date.getTime());
    const label = offset === 0 ? '今天' : offset === 1 ? '明天' : weekdays[date.getDay()];
    return `<button type="button" data-todo-date="${key}" class="${selectedTodoDate === key ? 'active' : ''}"><span>${label}</span><small>${date.getMonth() + 1}/${date.getDate()}</small></button>`;
  }).join('');
}

function openTodoDatePicker() {
  if (!$('#todo-input').value.trim()) return;
  renderTodoDatePicker();
  $('#todo-date-picker').hidden = false;
}

function setTodoDue(dateKey) {
  selectedTodoDate = dateKey;
  const time = $('#todo-due-time').value || '23:59';
  const due = new Date(`${dateKey}T${time}:00`);
  $('#todo-due').value = due.toISOString();
  $('#todo-due-badge').textContent = formatTodoDueBadge(due);
  $('#todo-due-badge').hidden = false;
  $('#todo-date-picker').hidden = true;
}

function clearTodoDue() {
  selectedTodoDate = null;
  $('#todo-due').value = '';
  $('#todo-due-badge').hidden = true;
  $('#todo-date-picker').hidden = true;
}

function playTimerSound(kind = 'start') {
  if (!state.settings.timerSound) return;
  try {
    timerAudioContext ||= new AudioContext();
    const context = timerAudioContext;
    const tones = kind === 'start' ? [660, 880] : kind === 'switch' ? [880, 660, 880] : [880, 660];
    tones.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const begins = context.currentTime + index * .16;
      oscillator.frequency.value = frequency;
      oscillator.type = 'sine';
      gain.gain.setValueAtTime(.0001, begins);
      gain.gain.exponentialRampToValueAtTime(.16, begins + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, begins + .13);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(begins);
      oscillator.stop(begins + .15);
    });
  } catch { /* Audio is optional and must never block the timer. */ }
}

function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.saveState(state).catch((error) => toast(`保存失败：${error.message}`)), 220);
}

function toast(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 2400);
}

function speak(text, duration = 4500) {
  if (!text) return;
  $('#speech').textContent = text;
  $('#speech').classList.add('visible');
  $('#character').classList.add('talking');
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => {
    $('#speech').classList.remove('visible');
    $('#character').classList.remove('talking');
  }, Math.min(9000, duration + text.length * 55));
}

function applyMachineVisual() {
  const character = $('#character');
  [...character.classList].filter((name) => name.startsWith('action-') || name.startsWith('expression-')).forEach((name) => character.classList.remove(name));
  character.classList.add(`action-${machine.action}`, `expression-${machine.expression}`);
  const visualState = `${machine.action}:${machine.expression}`;
  if (visualState !== lastVisualState) {
    character.classList.remove('state-enter');
    void character.offsetWidth;
    character.classList.add('state-enter');
    clearTimeout(motionTimer);
    motionTimer = setTimeout(() => character.classList.remove('state-enter'), 420);
    lastVisualState = visualState;
  }
  $('#activity-label').textContent = activityNames[machine.action];
}

function setAction(action, expression = 'neutral') {
  machine.set(action, expression);
  applyMachineVisual();
}

function dispatch(event, expressionContext = {}) {
  const changed = machine.dispatch(event, expressionContext);
  if (changed) applyMachineVisual();
  return changed;
}

function relationshipName(trust) {
  const stage = trustStage(trust);
  return stage === 1 ? '普通同事感' : stage === 2 ? '熟悉与主动关心' : '更私人的陪伴';
}

function renderCharacter() {
  const character = activeCharacter();
  const bond = activeBond();
  document.documentElement.style.setProperty('--character', character.color);
  document.documentElement.style.setProperty('--accent', character.accent);
  $('#character-name').textContent = character.name;
  $('#character').setAttribute('aria-label', character.name);
  $('#character-art').src = baseCharacterArt(character);
  $('#character-art').alt = `${character.name} Q 版立绘`;
  $('#pet-interact').setAttribute('aria-label', `点击与${character.name}互动`);
  $('#character-role').textContent = character.persona.userRelationship;
  $('#bond-stage').textContent = relationshipName(bond.trust);
  $('#trust-value').textContent = bond.trust;
  $('#trust-progress').style.width = `${bond.trust}%`;
  renderBondProgress();
  $('#persona-card').innerHTML = `<b>${escapeHtml(character.persona.traits.join(' · '))}</b><br>${escapeHtml(character.persona.speakingStyle)}`;
  const themeClasses = COLLECTIBLES.filter((item) => item.type === 'theme').map((item) => item.themeClass);
  document.body.classList.remove(...themeClasses);
  const activeTheme = COLLECTIBLES.find((item) => item.type === 'theme' && item.id === state.collection?.equippedTheme)
    || COLLECTIBLES.find((item) => item.id === 'theme_mirror_dark');
  if (activeTheme?.themeClass) document.body.classList.add(activeTheme.themeClass);
  const prop = COLLECTIBLES.find((item) => item.id === state.collection?.equippedProp && item.art);
  $('#desktop-collectible').hidden = !prop;
  if (prop) { $('#desktop-collectible').src = prop.art; $('#desktop-collectible').alt = prop.name; }
  renderMessages();
  renderMemories();
  renderCharacterSwitcher();
  renderProfile();
  updateArchiveUnreadIndicator();
}

function renderCharacterSwitcher() {
  const enabled = new Set(activeRosterIds());
  $('#character-switcher').innerHTML = state.characters.filter((character) => enabled.has(character.id)).map((character) => `
    <button class="character-choice ${character.id === state.activeCharacterId ? 'active' : ''}" data-character-id="${character.id}" title="${escapeHtml(character.name)}">
      <img src="${escapeHtml(character.art || './assets/lan-qingqiu.png')}" alt=""><span>${escapeHtml(character.name)}</span>
    </button>`).join('');
  const pinned = state.characters.find((character) => character.id === state.settings.pinnedCharacterId);
  $('#saved-character-status').textContent = pinned ? `启动时保持：${pinned.name}` : '尚未固定启动角色';
}

function renderMessages() {
  const items = state.conversation[state.activeCharacterId] || [];
  $('#messages').innerHTML = items.length
    ? items.map((item) => `<div class="message ${item.role === 'user' ? 'user' : ''} ${item.streaming ? 'streaming' : ''}"><time>${formatChatTimestamp(item.createdAt)}</time><span>${escapeHtml(item.text)}</span></div>`).join('')
    : `<div class="message system">${escapeHtml(activeCharacter().name)}会保持简短，不把这里变成聊天软件。</div>`;
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

function showChatView(view) {
  currentChatView = ['conversation', 'group', 'archive'].includes(view) ? view : 'conversation';
  $$('[data-chat-view]').forEach((button) => button.classList.toggle('active', button.dataset.chatView === currentChatView));
  $('#chat-conversation-view').hidden = currentChatView !== 'conversation';
  $('#group-chat-view').hidden = currentChatView !== 'group';
  $('#character-archive-view').hidden = currentChatView !== 'archive';
  if (currentChatView === 'group') renderGroupChat();
  if (currentChatView === 'archive') renderCharacterArchive();
}

function renderGroupChat() {
  ensureGroupChat(state);
  const messageBox = $('#group-messages');
  if (renderedGroupPresetId && messageBox && messageBox.scrollHeight) {
    const distanceFromBottom = messageBox.scrollHeight - messageBox.clientHeight - messageBox.scrollTop;
    groupScrollState.set(renderedGroupPresetId, { top: messageBox.scrollTop, follow: distanceFromBottom < 18 });
  }
  const room = activeGroupRoom(state);
  $('#group-room-list').hidden = groupRoomScreen !== 'list';
  $('#group-room-chat').hidden = groupRoomScreen !== 'chat' || !room;
  $('#group-room-presets').innerHTML = GROUP_PRESETS.map((preset) => {
    const participants = preset.participantIds.map((id) => state.characters.find((character) => character.id === id)).filter(Boolean);
    const savedRoom = state.groupChat.rooms[preset.id];
    const latest = savedRoom?.messages?.at(-1);
    const unread = Boolean(latest?.role === 'assistant' && Number(latest.createdAt || 0) > Number(savedRoom?.lastReadAt || 0));
    const preview = latest ? `${latest.characterId ? `${state.characters.find((item) => item.id === latest.characterId)?.name || '角色'}：` : ''}${latest.text}` : `${preset.relation} · ${participants.map((character) => character.name).join('、')}`;
    const time = latest?.createdAt ? new Date(latest.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '';
    return `<button type="button" data-group-preset="${preset.id}" class="group-room-row ${room?.presetId === preset.id ? 'active' : ''}"><span class="group-room-avatars ${preset.large ? 'large' : ''}">${participants.slice(0, 7).map((character) => `<img src="${escapeHtml(character.art)}" alt="">`).join('')}</span><span class="group-room-copy"><b>${escapeHtml(preset.name)}</b><small>${escapeHtml(preview.slice(0, 48))}</small></span><span class="group-room-meta"><time>${time}</time>${unread ? '<i aria-label="有未读消息"></i>' : ''}</span></button>`;
  }).join('');
  const participants = room?.participantIds.map((id) => state.characters.find((character) => character.id === id)).filter(Boolean) || [];
  const lifeLimit = room?.presetId === 'mirror_lounge' ? effectiveGroupLifeLimit(state) : null;
  $('#group-room-status').innerHTML = room
    ? `<strong>${escapeHtml(GROUP_PRESETS.find((preset) => preset.id === room.presetId)?.name || '多人房间')}</strong><span>${participants.map((character) => escapeHtml(character.name)).join('、')}${lifeLimit ? ` · 今日生活片段 ${Number(room.life?.count || 0)} / ${lifeLimit.total}` : ' · 轮流回应'}</span>`
    : '选择一个固定房间开始聊天';
  const messages = room?.messages || [];
  messageBox.innerHTML = messages.length ? messages.map((message) => {
    const character = message.characterId ? state.characters.find((item) => item.id === message.characterId) : null;
    return `<div class="message ${message.role === 'user' ? 'user' : 'group-character'} ${message.streaming ? 'streaming' : ''}" ${character ? `style="--speaker-color:${escapeHtml(character.color)}"` : ''}><time>${formatChatTimestamp(message.createdAt)}</time>${character ? `<b>${escapeHtml(character.name)}</b>` : ''}<span>${escapeHtml(message.text)}</span></div>`;
  }).join('') : '<div class="message system">房间里还没有开始说话。</div>';
  const scroll = room ? groupScrollState.get(room.presetId) : null;
  if (room && (!scroll || scroll.follow)) messageBox.scrollTop = messageBox.scrollHeight;
  else if (room) messageBox.scrollTop = Math.min(scroll.top, Math.max(0, messageBox.scrollHeight - messageBox.clientHeight));
  renderedGroupPresetId = room?.presetId || null;
  const locked = state.focus.active && state.focus.phase === 'work';
  const disabled = !room || locked;
  $('#group-chat-input').disabled = disabled;
  $('#group-chat-form').querySelector('button').disabled = disabled;
  $('#group-chat-input').placeholder = locked ? '工作计时中，休息阶段才能参与群聊' : groupReplyPending ? '有人正在输入…你也可以继续发' : room ? '和大家说点什么…' : '先选择一个多人房间…';
  if (room && currentChatView === 'group' && groupRoomScreen === 'chat') room.lastReadAt = Date.now();
}

function waitForGroupReply(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function splitGroupBurst(text) {
  const explicit = String(text || '').split(/\n+/).map((item) => item.trim()).filter(Boolean);
  if (explicit.length > 1) return explicit.slice(0, 3);
  const sentences = String(text || '').match(/[^。！？!?]+[。！？!?]?/g)?.map((item) => item.trim()).filter(Boolean) || [];
  return sentences.length > 1 ? sentences.slice(0, 3) : [String(text || '').trim()].filter(Boolean);
}

async function runGroupResponsePlan(presetId, userText, responsePlan) {
  const room = state.groupChat.rooms[presetId];
  if (!room) return;
  for (const planned of responsePlan) {
    await waitForGroupReply(planned.delayMs);
    const characterId = planned.characterId;
    const character = state.characters.find((item) => item.id === characterId);
    if (!character) continue;
    const canonicalReply = canonicalIdentityReply(characterId, userText);
    const fallbackReply = canonicalReply || offlineReply(character, userText, 'chat', state.bonds[characterId]?.trust || 0);
    const prompt = buildGroupCharacterPrompt(state, room, characterId, { style: planned.style });
    const assistantMessage = addGroupMessage(state, presetId, 'assistant', '', { characterId, activate: false });
    const renderRoom = () => {
      if (activeGroupRoom(state)?.presetId === presetId && currentChatView === 'group') renderGroupChat();
    };
    await streamIntoMessage([{ role: 'system', content: prompt }, { role: 'user', content: userText }], fallbackReply, assistantMessage, renderRoom);
    if (planned.style === 'burst') {
      const pieces = splitGroupBurst(assistantMessage.text);
      assistantMessage.text = pieces[0] || assistantMessage.text;
      for (const piece of pieces.slice(1)) {
        await waitForGroupReply(450 + Math.random() * 850);
        addGroupMessage(state, presetId, 'assistant', piece, { characterId, activate: false });
        renderRoom();
      }
    }
    queueSave();
  }
}

function sendGroupChat(rawText) {
  if (state.focus.active && state.focus.phase === 'work') { toast('工作计时中，休息阶段才能参与群聊'); return; }
  const text = String(rawText || '').trim();
  const room = activeGroupRoom(state);
  if (!text || !room) return;
  const presetId = room.presetId;
  addGroupMessage(state, presetId, 'user', text);
  groupScrollState.set(presetId, { top: Number.MAX_SAFE_INTEGER, follow: true });
  renderGroupChat();
  queueSave();
  const responsePlan = planGroupResponses(room, text);
  if (!responsePlan.length) return;
  groupReplyPending += 1;
  renderGroupChat();
  groupResponseQueue = groupResponseQueue
    .then(() => runGroupResponsePlan(presetId, text, responsePlan))
    .catch(() => {})
    .finally(() => {
      groupReplyPending = Math.max(0, groupReplyPending - 1);
      refreshAchievements();
      renderGroupChat();
      queueSave();
    });
}

function checkGroupLife() {
  if (state.focus.active && state.focus.phase === 'work' && state.settings?.groupLife?.allowDuringFocus === false) return;
  const event = emitDueGroupLife(state);
  if (!event) return;
  if (currentChatView === 'group') renderGroupChat();
  queueSave();
}

function archiveEntrySummary(entry) {
  if (entry.kind === 'fields') return `${entry.fields.length} 项身份与履历资料`;
  if (entry.kind === 'ratings') return `${entry.ratings.length} 项综合能力评估`;
  return entry.paragraphs?.[0]?.slice(0, 54) || '人物观察档案';
}

function renderCharacterArchive() {
  const reader = $('#character-archive-reader');
  const list = $('#character-archive-list');
  const selected = currentArchiveEntryId ? archiveEntry(archiveDatabase, currentArchiveEntryId) : null;
  if (selected && selected.character_id === state.activeCharacterId && archiveEntryIsUnlocked(state, selected, selected.character_id)) {
    renderCharacterArchiveReader(selected);
    return;
  }
  currentArchiveEntryId = null;
  reader.hidden = true;
  list.hidden = false;
  if (archiveDatabaseErrors.length) {
    list.innerHTML = `<div class="archive-empty">人物档案暂时无法读取：<br>${escapeHtml(archiveDatabaseErrors.slice(0, 3).join('；'))}</div>`;
    return;
  }
  const character = archiveCharacter(archiveDatabase, state.activeCharacterId);
  if (!character?.entries?.length) {
    list.innerHTML = '<div class="archive-empty">当前角色还没有人物档案。</div>';
    return;
  }
  const trust = Number(activeBond()?.trust || 0);
  const unlockedCount = character.entries.filter((entry) => archiveEntryIsUnlocked(state, entry, state.activeCharacterId)).length;
  list.innerHTML = `<div class="archive-summary"><strong>${escapeHtml(character.display_name)}</strong><span>${escapeHtml(character.subtitle || '')}</span><small>亲密度 ${trust}/100 · 已解锁 ${unlockedCount}/${character.entries.length}</small></div>` + character.entries.map((entry) => {
    const unlocked = archiveEntryIsUnlocked(state, entry, state.activeCharacterId);
    const unread = unlocked && archiveEntryIsUnread(state, entry.entry_id);
    return `<button type="button" class="archive-entry" data-archive-entry="${escapeHtml(entry.entry_id)}" ${unlocked ? '' : 'disabled'}>
      <div><strong>${unlocked ? '◇' : '▣'} ${escapeHtml(entry.title)}${unread ? '<i class="archive-unread-dot" aria-label="未阅读"></i>' : ''}</strong><span>${escapeHtml(unlocked ? archiveEntrySummary(entry) : `达到亲密度 ${entry.unlock_trust} 后解锁`)}</span></div>
      <b>${unlocked ? '已解锁' : '未解锁'}</b><small>${entry.unlock_trust ? `亲密度 ${entry.unlock_trust}` : '初始开放'}</small>
    </button>`;
  }).join('');
  updateArchiveUnreadIndicator();
}

function updateArchiveUnreadIndicator() {
  const character = archiveCharacter(archiveDatabase, state.activeCharacterId);
  const hasUnread = Boolean(character?.entries?.some((entry) => archiveEntryIsUnlocked(state, entry, state.activeCharacterId)
    && archiveEntryIsUnread(state, entry.entry_id)));
  const tab = document.querySelector('[data-chat-view="archive"]');
  if (tab) tab.classList.toggle('has-unread', hasUnread);
  const chatTool = document.querySelector('[data-open-panel="chat"]');
  if (chatTool) chatTool.classList.toggle('has-archive-unread', hasUnread);
}

function archiveEntryContent(entry) {
  if (entry.kind === 'fields') return `<dl class="archive-fields">${entry.fields.map((field) => `<div><dt>${escapeHtml(field.label)}</dt><dd>${escapeHtml(field.value)}</dd></div>`).join('')}</dl>`;
  if (entry.kind === 'ratings') return `<div class="archive-ratings">${entry.ratings.map((rating) => `<article><header><strong>${escapeHtml(rating.item)}</strong><b>${escapeHtml(rating.rating)}</b></header><p>${escapeHtml(rating.summary)}</p></article>`).join('')}</div>`;
  return `<div class="archive-prose">${(entry.paragraphs || []).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}</div>`;
}

function renderCharacterArchiveReader(entry) {
  const list = $('#character-archive-list');
  const reader = $('#character-archive-reader');
  list.hidden = true;
  reader.hidden = false;
  reader.innerHTML = `<div class="archive-reader-head"><button type="button" data-archive-back>‹ 角色档案</button><div><strong>${escapeHtml(entry.title)}</strong><small>${entry.unlock_trust ? `亲密度 ${entry.unlock_trust} 解锁` : '初始开放'}</small></div></div>
    <div class="archive-document">${archiveEntryContent(entry)}${entry.unlock_dialogue ? `<blockquote><b>${escapeHtml(entry.character_name)}</b><p>${escapeHtml(entry.unlock_dialogue.replace(/^解锁对白\s*/, ''))}</p></blockquote>` : ''}</div>`;
}

function openCharacterArchiveEntry(entryId) {
  const entry = archiveEntry(archiveDatabase, entryId);
  if (!entry || entry.character_id !== state.activeCharacterId || !archiveEntryIsUnlocked(state, entry, entry.character_id)) return;
  currentArchiveEntryId = entryId;
  markArchiveRead(state, entryId);
  refreshAchievements();
  renderCharacterArchiveReader(entry);
  updateArchiveUnreadIndicator();
  queueSave();
}

function closeCharacterArchiveReader() {
  currentArchiveEntryId = null;
  renderCharacterArchive();
  queueSave();
}

function formatChatTimestamp(createdAt) {
  if (!createdAt) return '历史记录';
  return new Date(createdAt).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function renderBondProgress() {
  const bond = activeBond();
  const today = localDateKey();
  const progress = state.bondProgress?.[state.activeCharacterId];
  const gainedToday = progress?.date === today ? Number(progress.gainedToday || 0) : 0;
  const pool = state.deviceBondPool || { workSeconds: 0, keyCount: 0 };
  const requirement = deviceBondRequirement(bond.trust);
  $('#bond-daily-status').textContent = `今日亲密度 ${gainedToday} / ${BOND_DAILY_LIMIT}`;
  $('#time-token-balance').textContent = `${Math.floor(pool.workSeconds / 60)} 分钟`;
  $('#key-token-balance').textContent = `${Math.floor(pool.keyCount).toLocaleString('zh-CN')} 次`;
  $('#time-token-requirement').textContent = `下一点需要 ${Math.ceil(requirement.workSeconds / 60)} 分钟工作计时`;
  $('#key-token-requirement').textContent = '用于收藏、称号与外观';
  const redemption = state.deviceRedemption?.date === today ? Number(state.deviceRedemption.count || 0) : 0;
  $$('[data-redeem-currency]').forEach((button) => {
    button.disabled = pool.workSeconds < requirement.workSeconds || redemption >= 1 || bond.trust >= 100;
  });
}

function achievementIcon(category) {
  return `./assets/achievements/${['focus', 'todo', 'routine', 'interaction', 'device', 'character'].includes(category) ? category : 'hidden'}.svg`;
}

function showProfileView(view) {
  currentProfileView = ['overview', 'achievements', 'collection'].includes(view) ? view : 'overview';
  $$('[data-profile-view]').forEach((button) => button.classList.toggle('active', button.dataset.profileView === currentProfileView));
  $$('.profile-view').forEach((panel) => { panel.hidden = panel.id !== `profile-${currentProfileView}`; });
  if (currentProfileView === 'achievements') {
    for (const record of Object.values(state.achievements || {})) record.seenAt ||= Date.now();
    queueSave();
  }
  renderProfile();
}

function renderProfile() {
  ensureProfileSystems(state);
  const summary = profileSummary(state);
  $('#profile-display-name').textContent = state.userProfile.displayName || '你';
  $('#profile-avatar').textContent = (state.userProfile.displayName && state.userProfile.displayName !== '你') ? [...state.userProfile.displayName].slice(0, 2).join('').toUpperCase() : 'ME';
  $('#profile-current-title').textContent = state.collection.currentTitle || '本地生活档案';
  $('#profile-account-status').textContent = `本地玩家 · ${Number(state.userProfile.renameCount || 0) ? '已设置称呼' : '尚未设置称呼'}`;
  const renameCost = userRenamePrice(state);
  $('#profile-name-cost').textContent = renameCost
    ? `本次修改需要 ${renameCost.toLocaleString('zh-CN')} 次按键代币 · 当前 ${Math.floor(state.deviceBondPool?.keyCount || 0).toLocaleString('zh-CN')} 次`
    : '首次设置用户名免费；之后每次修改需要 3,000 次按键代币';
  $('#profile-name-save').textContent = renameCost ? `支付 ${renameCost.toLocaleString('zh-CN')} 并保存` : '免费保存';
  $('#profile-stat-grid').innerHTML = `<div><strong>${summary.focusMinutes}</strong><span>专注分钟</span></div><div><strong>${summary.completedTodos}</strong><span>完成待办</span></div><div><strong>${summary.activeDays}</strong><span>记录天数</span></div><div><strong>${summary.unlockedAchievements}/${ACHIEVEMENTS.length}</strong><span>成就</span></div>`;
  const unlockedCount = Object.keys(state.achievements).length;
  const unreadCount = Object.values(state.achievements).filter((item) => !item.seenAt).length;
  $('#achievement-summary').innerHTML = `<strong>${unlockedCount} / ${ACHIEVEMENTS.length}</strong><span>已解锁${unreadCount ? ` · ${unreadCount} 项新成就` : ''}</span>`;
  const categories = [['all', '全部'], ...Object.entries(ACHIEVEMENT_CATEGORIES)];
  $('#achievement-filters').innerHTML = categories.map(([id, label]) => `<button type="button" data-achievement-filter="${id}" class="${id === currentAchievementFilter ? 'active' : ''}">${escapeHtml(label)}</button>`).join('');
  const visibleAchievements = ACHIEVEMENTS.filter((item) => currentAchievementFilter === 'all' || item.category === currentAchievementFilter);
  $('#achievement-list').innerHTML = visibleAchievements.map((item) => {
    const record = state.achievements[item.id];
    const concealed = item.hidden && !record;
    return `<article class="achievement-card ${record ? 'unlocked' : 'locked'}"><img src="${achievementIcon(item.icon)}" alt=""><div><strong>${concealed ? '？？？' : escapeHtml(item.name)}</strong><span>${concealed ? '隐藏条件尚未达成' : escapeHtml(item.description)}</span>${record ? `<small>${new Date(record.unlockedAt).toLocaleDateString('zh-CN')} 解锁</small>` : ''}</div></article>`;
  }).join('');
  const keyBalance = Math.floor(state.deviceBondPool?.keyCount || 0);
  $('#collection-key-balance').textContent = keyBalance.toLocaleString('zh-CN');
  $('#collection-list').innerHTML = COLLECTIBLES.map((item) => {
    const owned = state.collection.unlocked.includes(item.id) || (item.type === 'title' && state.collection.titles.includes(item.name));
    const equipped = (item.type === 'theme' && state.collection.equippedTheme === item.id)
      || (item.type === 'prop' && state.collection.equippedProp === item.id)
      || (item.type === 'title' && state.collection.currentTitle === item.name);
    const preview = item.art ? `<img src="${item.art}" alt="">` : `<i class="collectible-swatch ${item.type === 'theme' ? `theme-preview ${item.themeClass}` : item.id}"></i>`;
    const buttonLabel = item.type === 'theme' && equipped ? '当前主题' : equipped ? '取消使用' : owned ? '使用' : '购买';
    return `<article class="collection-card">${preview}<div><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.preview)}</span><small>${owned ? '已拥有' : `${item.cost.toLocaleString('zh-CN')} 按键代币`}</small></div><button type="button" data-collectible="${item.id}" data-collectible-action="${owned ? 'equip' : 'buy'}" ${item.type === 'theme' && equipped ? 'disabled' : ''}>${buttonLabel}</button></article>`;
  }).join('');
}

function refreshAchievements(announce = true) {
  const unlocked = evaluateAchievements(state);
  if (unlocked.length && announce) toast(unlocked.length === 1 ? `成就解锁：${unlocked[0].name}` : `解锁了 ${unlocked.length} 项新成就`);
  return unlocked;
}

function renderMemories() {
  const memories = activeBond().privateMemories.filter((item) => ['preference', 'important_event', 'relationship'].includes(item.kind));
  $('#memory-list').innerHTML = memories.length
    ? memories.slice(0, 8).map((item) => `<div class="memory-item"><span>${escapeHtml(item.text)}</span><button data-memory-delete="${item.id}">×</button></div>`).join('')
    : '<div class="todo-empty">还没有值得长期记住的事</div>';
}

function renderTodos() {
  const selected = dateFromKey(agendaDate);
  const today = localDateKey();
  $('#agenda-date-label').textContent = agendaDate === today
    ? '今日记录'
    : `${selected.getMonth() + 1} 月 ${selected.getDate()} 日记录`;
  const openItems = sortOpenTodos(state.todos);
  const completedGroups = groupCompletedTodosByDate(state.todos);
  const completedCount = completedGroups.reduce((sum, group) => sum + group.items.length, 0);
  $('#todo-list-label').textContent = `全部待办 · ${openItems.length} 未完成 / ${completedCount} 已完成`;
  const renderTodo = (todo) => {
        const due = todo.dueAt ? new Date(todo.dueAt) : null;
        const overdue = due && !todo.completed && due.getTime() < Date.now();
        const completedAt = todo.completedAt ? new Date(todo.completedAt) : null;
        const investedMinutes = Math.round((state.activityLog || []).filter((entry) => entry.todoId === todo.id && ['focus', 'work_session'].includes(entry.type)).reduce((sum, entry) => sum + Number(entry.durationMs || 0), 0) / 60000);
        const baseMeta = todo.completed
          ? `已完成 · ${completedAt?.toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) || '时间未记录'}`
          : due ? `${overdue ? '已逾期 · ' : 'DDL · '}${due.toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' })}` : '无截止时间';
        const meta = `${baseMeta}${investedMinutes ? ` · 已投入 ${investedMinutes} 分钟` : ''}`;
        const active = (state.focus.active || state.focus.paused) && state.focus.linkedTodoId === todo.id;
        return `<div class="todo-item ${todo.completed ? 'done' : ''} ${overdue ? 'overdue' : ''}"><button class="todo-check" data-todo-toggle="${todo.id}">${todo.completed ? '✓' : ''}</button><span><b>${escapeHtml(todo.title)}</b><small>${meta}</small></span><button class="todo-start ${active ? 'active' : ''}" data-todo-start="${todo.id}" ${todo.completed ? 'disabled' : ''} title="${active ? '正在处理' : '开始处理'}">${active ? '■' : '▶'}</button><button data-todo-delete="${todo.id}">×</button></div>`;
  };
  const completedHtml = completedGroups.length
    ? `<div class="todo-completed-heading"><strong>已完成记录</strong><span>${completedCount} 件</span></div>${completedGroups.map((group) => `<section class="todo-day-group"><div class="todo-day-divider"><strong>${completedDateLabel(group.dateKey)}</strong><span>${group.items.length} 件</span></div>${group.items.map(renderTodo).join('')}</section>`).join('')}`
    : '';
  $('#todo-list').innerHTML = openItems.length || completedCount
    ? `${openItems.map(renderTodo).join('')}${completedHtml}`
    : '<div class="todo-empty">还没有待办</div>';
  renderTodayOverview();
}

function publishTodos() {
  api.publishTodos?.(state.todos).catch((error) => console.error('待办小组件同步失败', error));
}

function completedDateLabel(dateKey) {
  if (dateKey === 'earlier') return '较早完成';
  const today = localDateKey();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateKey === today) return '今天';
  if (dateKey === localDateKey(yesterday.getTime())) return '昨天';
  const date = dateFromKey(dateKey);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()]}`;
}

function renderTodayOverview() {
  const summary = agendaSummary(state);
  const date = new Date();
  $('#today-overview-date').textContent = `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  $('#today-work-total').textContent = `${summary.workMinutes} 分钟`;
  $('#today-overview-stats').innerHTML = `今天完成了 <b>${summary.completedCount}</b> 件，清单里还有 <b>${summary.openCount}</b> 件。`;
  $('#today-priority-task').innerHTML = summary.primaryTodo
    ? `<span>接下来</span><strong>${escapeHtml(summary.primaryTodo.title)}</strong><small>${summary.primaryTodo.dueAt ? formatTodoDueBadge(summary.primaryTodo.dueAt) : '没有设置截止时间'}</small>`
    : '<span>接下来</span><strong>今天的待办已经清空</strong><small>可以安心收尾，或者记下一件新事</small>';
  const startButton = $('#today-start-primary');
  const activeTodo = (state.focus.active || state.focus.paused) && state.focus.linkedTodoId && state.todos.find((todo) => todo.id === state.focus.linkedTodoId);
  startButton.disabled = !summary.primaryTodo || state.focus.active || state.focus.paused;
  startButton.textContent = activeTodo ? `正在处理：${activeTodo.title.slice(0, 10)}` : '开始最重要任务';
  const closed = (state.activityLog || []).some((entry) => entry.type === 'daily_review' && localDateKey(entry.createdAt) === summary.dateKey);
  $('#today-close-day').textContent = closed ? '已完成今日收尾' : '今日收尾';
}

function renderRoutine() {
  const policy = activeCharacter().coachingPolicy;
  $('#routine-summary').innerHTML = `<div><strong>${policy.hydrationMinutes}m</strong><span>喝水</span></div><div><strong>${policy.sedentaryMinutes}m</strong><span>久坐</span></div><div><strong>${policy.breakMinutes}m</strong><span>休息</span></div>`;
  $('#quiet-start').value = state.reminders.global.quietStart;
  $('#quiet-end').value = state.reminders.global.quietEnd;
  $('#min-interval').value = state.reminders.global.minIntervalMinutes;
  $('#daily-limit').value = state.reminders.global.dailyReminderLimit;
  renderDailyActivity();
  renderSmartWorkTracking();
}

function renderDailyActivity() {
  const entries = (state.activityLog || []).filter((entry) => localDateKey(entry.createdAt) === agendaDate);
  const count = (type) => entries.filter((entry) => entry.type === type).length;
  const workMs = entries.filter((entry) => ['focus', 'work_session'].includes(entry.type)).reduce((sum, entry) => sum + (entry.durationMs || 0), 0);
  $('#daily-activity-summary').innerHTML = `<span><b>${Math.round(workMs / 60000)}</b> 分钟工作</span><i>·</i><span><b>${count('hydrate')}</b> 次喝水</span><i>·</i><span><b>${count('move') + count('break')}</b> 次活动/休息</span>`;
  renderLifeJournal(entries);
  renderWeeklyReview();
  renderUsageCalendar();
  renderUsageStats();
}

function renderLifeJournal(entries) {
  const kinds = {
    hydrate: { label: '喝水', empty: '尚未记录' },
    move: { label: '活动', empty: '尚未活动' },
    break: { label: '休息', empty: '尚未休息' }
  };
  const lifeEntries = entries.filter((entry) => kinds[entry.type]).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const selected = dateFromKey(agendaDate);
  const isToday = agendaDate === localDateKey();
  $('#life-journal-title').textContent = isToday ? '今日生活节奏' : `${selected.getMonth() + 1} 月 ${selected.getDate()} 日生活记录`;
  $('#life-journal-note').textContent = isToday ? '照顾身体也算今天的重要事项' : '正在回看历史；回到今天后才能新增记录';
  $('#life-journal-total').textContent = `${lifeEntries.length} 次`;
  const undoButton = $('#life-undo');
  const latest = lifeEntries[0];
  const canUndo = isToday && latest && Date.now() - Number(latest.createdAt || 0) <= 120000;
  undoButton.hidden = !canUndo;
  undoButton.dataset.entryId = canUndo ? latest.id : '';
  for (const [kind, meta] of Object.entries(kinds)) {
    const matching = lifeEntries.filter((entry) => entry.type === kind);
    const latest = matching[0];
    const status = latest
      ? `${matching.length} 次 · 上次 ${new Date(latest.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
      : meta.empty;
    $(`#life-${kind}-status`).textContent = status;
  }
  $$('.life-action').forEach((button) => {
    button.disabled = !isToday;
    button.title = isToday ? '现在记录一次' : '历史日期不可新增；请先回到今天';
  });
  $('#life-timeline').innerHTML = lifeEntries.length
    ? lifeEntries.slice(0, 6).map((entry) => `<div><time>${new Date(entry.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time><span>${kinds[entry.type].label}</span></div>`).join('')
    : '<div class="life-timeline-empty">这一天还没有生活记录</div>';
}

function formatReviewDuration(minutes) {
  const value = Math.max(0, Number(minutes || 0));
  if (value < 60) return `${value} 分钟`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

function weeklyReviewLine(summary) {
  if (!summary.workMinutes && !summary.completedCount) return '这周还没有形成记录。先完成一件小事，周回顾就会慢慢长出来。';
  const facts = `完成 ${summary.completedCount} 件，留下 ${formatReviewDuration(summary.workMinutes)}有效工作记录`;
  const lines = {
    lan_qingqiu: `${facts}。节奏已经有形了，下周只需要继续守住最重要的部分。`,
    lin_cang: `${facts}。样本还不算多，但已经足够看出你的真实节奏。`,
    karlie_bernadotte: `${facts}。不错，这些是赢下来的，不是漂亮报表凑出来的。`,
    xu_tuan: `${facts}。记录有效，下一周不需要盲目增加负荷。`,
    ji_fengzhi: `${facts}。这周的路走得还算稳，绕开的弯路也不算白费。`,
    shiliu: `${facts}。至少这份记录没有替你粉饰，也没有否认你的努力。`,
    thirty_seven: `${facts}。路线可用，下周按体力调整速度。`
  };
  return lines[activeCharacter().id] || lines.lan_qingqiu;
}

function renderWeeklyReview() {
  const summary = weeklySummary(state, weekReviewAnchor);
  const start = dateFromKey(summary.startKey);
  const end = dateFromKey(summary.endKey);
  const currentWeek = startOfWeek();
  const shownWeek = startOfWeek(weekReviewAnchor);
  $('#week-review-range').textContent = `${start.getMonth() + 1}/${start.getDate()}—${end.getMonth() + 1}/${end.getDate()}`;
  $('#week-review-next').disabled = shownWeek.getTime() >= currentWeek.getTime();
  $('#week-review-stats').innerHTML = `<strong>这一周完成了 ${summary.completedCount} 件事。</strong><span>记录 ${formatReviewDuration(summary.workMinutes)}有效工作，留下 ${summary.focusCount} 段计时；喝水 ${summary.hydrationCount} 次，活动或休息 ${summary.movementCount} 次。</span>`;
  const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
  const today = localDateKey();
  $('#week-review-days').innerHTML = summary.days.map((day, index) => {
    const date = dateFromKey(day.dateKey);
    const hasRecord = day.workMinutes || day.completedCount || day.hydrationCount || day.movementCount;
    const title = `${day.dateKey} · 工作 ${day.workMinutes} 分钟 · 完成 ${day.completedCount} 件`;
    return `<button type="button" data-week-date="${day.dateKey}" class="week-day ${day.dateKey === today ? 'today' : ''} ${day.dateKey === agendaDate ? 'selected' : ''} ${hasRecord ? 'has-record' : ''}" title="${title}"><span>周${weekdays[index]}</span><strong>${date.getDate()}</strong><i></i><small>${day.completedCount ? `完成 ${day.completedCount}` : day.workMinutes ? `${day.workMinutes}m` : '—'}</small></button>`;
  }).join('');
  const appText = summary.topApps.length ? summary.topApps.map((app) => `${escapeHtml(app.name)} ${formatReviewDuration(app.minutes)}`).join(' · ') : '本周暂无软件使用记录';
  const busiestText = summary.workMinutes ? `最投入的一天是${completedDateLabel(summary.busiestDay.dateKey)}，记录了 ${formatReviewDuration(summary.busiestDay.workMinutes)}。` : '这一周还没有形成明显的工作高峰。';
  $('#week-review-highlights').innerHTML = `<p>${busiestText}</p><p>常用软件：${appText}。</p>`;
  $('#week-review-comment').textContent = weeklyReviewLine(summary);
  $('#week-review-completed').innerHTML = summary.completedTodos.length
    ? summary.completedTodos.slice(0, 5).map((todo) => `<div><span>${escapeHtml(todo.title)}</span><time>${new Date(todo.completedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric' })}</time></div>`).join('')
    : '<div class="week-review-empty">这一周还没有已完成待办</div>';
}

function recordSmartWorkSession(record, label = '智能工作记录') {
  if (!record || Number(record.seconds || 0) < 60) return null;
  const durationMs = Math.round(record.seconds * 1000);
  const entry = recordActivity(state, 'work_session', label, record.endedAt || Date.now(), {
    durationMs,
    startedAt: record.startedAt,
    source: record.source || 'automatic'
  });
  state.deviceBondPool ||= { workSeconds: 0, keyCount: 0 };
  state.deviceBondPool.workSeconds += Math.round(record.seconds);
  return entry;
}

function renderSmartWorkTracking() {
  const tracking = ensureWorkTracking(state);
  const minutes = Math.floor(tracking.sessionSeconds / 60);
  $('#smart-work-status').textContent = tracking.active ? `正在记录 · ${minutes} 分钟` : tracking.paused ? '已因离开电脑自动暂停' : '尚未开始';
  $('#smart-work-detail').textContent = tracking.active
    ? '只累计设备处于活跃状态的时间'
    : tracking.paused ? '再次回到工作软件时会询问是否继续' : '检测到持续使用工作软件时会询问你';
  $('#smart-work-toggle').textContent = tracking.active ? '结束并保存' : '手动开始';
  const prompt = tracking.prompt;
  $('#work-detection-card').hidden = !prompt;
  if (prompt) {
    $('#work-detection-title').textContent = prompt.mode === 'resume' ? '欢迎回来，要继续记录吗？' : '检测到持续工作';
    $('#work-detection-copy').textContent = prompt.mode === 'resume'
      ? `${prompt.app || '工作软件'}已经恢复活跃。`
      : `你已经在 ${prompt.app || '工作软件'} 活跃约 ${Math.max(1, Math.round(prompt.detectedSeconds / 60))} 分钟，要把这段计入工作吗？`;
    $('#work-detection-accept').textContent = prompt.mode === 'resume' ? '继续记录' : '计入并继续';
  }
  setTimeout(() => updateClickThrough(), 0);
}

function dateFromKey(key) {
  const [year, month, day] = String(key).split('-').map(Number);
  return new Date(year, month - 1, day);
}

function usageRecordDates() {
  const dates = new Set();
  for (const [date, stats] of Object.entries(state.usageStats || {})) {
    const hasMetrics = Number(stats?.activeSeconds || 0) > 0 || Number(stats?.keyCount || 0) > 0 || Object.keys(stats?.apps || {}).length > 0;
    if (stats?.petOpened || hasMetrics) dates.add(date);
  }
  for (const entry of state.activityLog || []) if (entry.createdAt) dates.add(localDateKey(entry.createdAt));
  for (const items of Object.values(state.conversation || {})) {
    for (const item of items || []) if (item.createdAt) dates.add(localDateKey(item.createdAt));
  }
  for (const room of Object.values(state.groupChat?.rooms || {})) {
    for (const item of room.messages || []) if (item.createdAt) dates.add(localDateKey(item.createdAt));
  }
  return dates;
}

function renderUsageCalendar() {
  const year = usageCalendarMonth.getFullYear();
  const month = usageCalendarMonth.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const mondayOffset = (first.getDay() + 6) % 7;
  const available = usageRecordDates();
  $('#usage-month-label').textContent = `${year} 年 ${month + 1} 月`;
  const cells = Array.from({ length: mondayOffset }, () => '<i></i>');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const enabled = available.has(key);
    cells.push(`<button type="button" data-usage-date="${key}" ${enabled ? '' : 'disabled'} class="${key === agendaDate ? 'selected' : ''}" aria-label="${key}${enabled ? '有记录' : '无记录'}">${day}</button>`);
  }
  $('#usage-calendar-days').innerHTML = cells.join('');
}

function renderUsageStats() {
  const stats = state.usageStats?.[agendaDate] || { activeSeconds: 0, keyCount: 0, apps: {} };
  const selected = dateFromKey(agendaDate);
  $('#usage-selected-date').textContent = `${selected.getFullYear()} 年 ${selected.getMonth() + 1} 月 ${selected.getDate()} 日 · 历史档案`;
  $('#usage-summary').innerHTML = `<div><strong>${Math.round(stats.activeSeconds / 60)}</strong><span>屏幕活跃分钟</span></div><div><strong>${stats.keyCount.toLocaleString('zh-CN')}</strong><span>按键次数</span></div>`;
  const apps = Object.entries(stats.apps || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
  $('#app-usage-list').innerHTML = apps.length ? apps.map(([name, seconds]) => `<div><span>${escapeHtml(name)}</span><b>${Math.max(1, Math.round(seconds / 60))} 分钟</b></div>`).join('') : '<div class="todo-empty">启用后显示前台软件使用时长</div>';
}

function applyActivitySample(sample) {
  if (sample.error) {
    $('#usage-permission-note').textContent = `统计组件未能启动：${sample.error}`;
    return;
  }
  const date = localDateKey();
  state.usageStats ||= {};
  const stats = state.usageStats[date] ||= { activeSeconds: 0, keyCount: 0, apps: {}, petOpened: true };
  stats.petOpened = true;
  stats.activeSeconds += Number(sample.activeSeconds || 0);
  stats.keyCount += Number(sample.keyCount || 0);
  state.deviceBondPool ||= { workSeconds: 0, keyCount: 0 };
  state.deviceBondPool.keyCount += Number(sample.keyCount || 0);
  for (const [name, seconds] of Object.entries(sample.apps || {})) stats.apps[name] = (stats.apps[name] || 0) + Number(seconds || 0);
  $('#usage-permission-note').textContent = sample.accessibilityGranted
    ? '统计已启用；仅保存聚合数量，不记录具体输入内容。'
    : '屏幕和软件时长已启用；按键计数需要在系统设置中允许辅助功能/输入监控。';
  $('#enable-usage-monitor').textContent = '统计运行中';
  $('#enable-usage-monitor').disabled = true;
  if (agendaDate === date) renderUsageStats();
  renderUsageCalendar();
  renderBondProgress();
  usageMonitorRunning = true;
  if (Number(sample.activeSeconds || 0) <= 0 && state.focus.active) pauseActiveFocus('idle');
  const workResult = processWorkActivitySample(state, sample);
  if (workResult.type === 'auto_paused') {
    if (recordSmartWorkSession(workResult.record)) {
      speak('检测到你已经离开电脑，这一段工作已自动保存。回来后可以继续。', 5200);
      renderDailyActivity();
    }
  }
  renderSmartWorkTracking();
  queueSave();
}

function updateChatAvailability() {
  const locked = state.focus.active && state.focus.phase === 'work';
  $('#chat-input').disabled = locked;
  $('#chat-form').querySelector('button').disabled = locked;
  $('#chat-input').placeholder = locked ? '工作计时中，休息阶段才能打字聊天' : '说点什么…';
  $$('.quick-row [data-quick]').forEach((button) => { button.disabled = locked; });
  renderGroupChat();
}

function renderFocus() {
  const focus = ensureFocusGuard(state);
  focus.timerMode ||= 'countdown';
  focus.phase ||= 'work';
  const total = focus.durationMinutes * 60000;
  const elapsed = focus.accumulatedElapsedMs + (focus.active ? Math.max(0, Date.now() - focus.startedAt) : 0);
  const remaining = focus.timerMode === 'countdown'
    ? (focus.active ? Math.max(0, focus.endsAt - Date.now()) : focus.paused ? Math.max(0, focus.pausedRemainingMs || 0) : total)
    : elapsed;
  const seconds = Math.max(0, Math.floor(remaining / 1000));
  const linkedTodo = state.focus.linkedTodoId ? state.todos.find((todo) => todo.id === state.focus.linkedTodoId) : null;
  $('#focus-clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('#desktop-timer-clock').textContent = $('#focus-clock').textContent;
  $('#desktop-timer-phase').textContent = focus.paused ? '计时已暂停' : linkedTodo && focus.phase === 'work' ? `工作 · ${linkedTodo.title.slice(0, 8)}` : `${focus.phase === 'work' ? '工作' : '休息'} · ${focus.timerMode === 'countdown' ? '倒计时' : '正计时'}`;
  $('#focus-linked-task').textContent = linkedTodo ? `当前任务：${linkedTodo.title}` : '尚未关联待办';
  $('#desktop-timer').hidden = !state.settings.showDesktopTimer;
  $('#desktop-timer').classList.toggle('is-rest', state.focus.phase === 'rest');
  $('#focus-toggle').textContent = focus.active ? '结束计时' : focus.paused ? '结束本轮' : `开始${focus.phase === 'work' ? '工作' : '休息'}`;
  $('#focus-duration').disabled = focus.active || focus.paused;
  if (![...$('#focus-duration').options].some((option) => Number(option.value) === state.focus.durationMinutes)) {
    $('#focus-duration').add(new Option(`${state.focus.durationMinutes} 分钟`, String(state.focus.durationMinutes)));
  }
  $('#focus-duration').value = String(state.focus.durationMinutes);
  $$('[data-timer-mode]').forEach((button) => button.classList.toggle('active', button.dataset.timerMode === state.focus.timerMode));
  $$('[data-focus-phase]').forEach((button) => button.classList.toggle('active', button.dataset.focusPhase === state.focus.phase));
  const progress = focus.timerMode === 'countdown' ? (focus.active || focus.paused ? 1 - remaining / total : 0) : Math.min(1, elapsed / total);
  $('#focus-ring').style.strokeDashoffset = String(320.44 * (1 - Math.max(0, Math.min(1, progress))));
  updateChatAvailability();
  $('#focus-recovery-card').hidden = !focus.paused;
  if (focus.paused) {
    $('#focus-recovery-copy').textContent = `${linkedTodo ? `“${linkedTodo.title.slice(0, 20)}”` : focus.phase === 'work' ? '本轮工作' : '本轮休息'}已在你离开时暂停，离开期间没有计时。`;
  }
  setTimeout(() => updateClickThrough(), 0);
  if (focus.active && focus.timerMode === 'countdown' && remaining <= 0) completeFocus(true);
}

function recordFocusSegment(result, label = '自动暂停前的工作') {
  if (!result || result.segmentDurationMs < 1000) return;
  const linkedTodo = result.linkedTodoId ? state.todos.find((todo) => todo.id === result.linkedTodoId) : null;
  if (result.phase === 'work') {
    recordActivity(state, 'focus', linkedTodo ? `处理待办：${linkedTodo.title}` : label, result.endedAt || Date.now(), { durationMs: result.segmentDurationMs, timerMode: result.timerMode, todoId: linkedTodo?.id || null, todoTitle: linkedTodo?.title || null, autoPaused: true, pauseReason: result.reason });
    state.deviceBondPool ||= { workSeconds: 0, keyCount: 0 };
    state.deviceBondPool.workSeconds += Math.floor(result.segmentDurationMs / 1000);
  } else {
    recordActivity(state, 'break', '自动暂停前的休息', result.endedAt || Date.now(), { durationMs: result.segmentDurationMs, autoPaused: true, pauseReason: result.reason });
  }
}

function pauseActiveFocus(reason = 'idle', now = Date.now()) {
  const result = pauseFocus(state, now, reason);
  if (!result) return false;
  recordFocusSegment(result, reason === 'system_suspend' ? '休眠前的工作' : '离开电脑前的工作');
  setAction('sit');
  render(); queueSave();
  return true;
}

function render() {
  refreshAchievements(achievementAnnouncementsEnabled);
  renderCharacter(); renderTodos(); renderRoutine(); renderFocus(); renderSettings(); renderPositionLock(); applyMachineVisual();
  if (currentChatView === 'archive') renderCharacterArchive();
  if (currentChatView === 'group') renderGroupChat();
}

function renderSettings() {
  state.settings ||= { petScale: 1 };
  const percent = Math.round((state.settings.petScale || 1) * 100);
  $('#pet-scale').value = String(percent);
  $('#pet-scale-value').textContent = `${percent}%`;
  document.documentElement.style.setProperty('--pet-scale', String(state.settings.petScale || 1));
  $('#persona-prompt').value = activeCharacter().persona.customPrompt || '';
  $('#world-context').value = state.worldContext || '';
  $('#show-desktop-timer').checked = state.settings.showDesktopTimer !== false;
  $('#timer-sound').checked = state.settings.timerSound !== false;
  $('#timer-auto-cycle').checked = state.settings.timerAutoCycle !== false;
  $('#timer-work-minutes').value = String(state.settings.workMinutes || 25);
  $('#timer-rest-minutes').value = String(state.settings.restMinutes || 5);
  const workTracking = ensureWorkTracking(state);
  $('#smart-work-enabled').checked = workTracking.enabled;
  $('#smart-work-detection-minutes').value = String(Math.round(workTracking.detectionSeconds / 60));
  if (document.activeElement !== $('#smart-work-apps')) $('#smart-work-apps').value = workTracking.workApps.join('\n');
  $('#lore-enabled').checked = state.lore?.enabled !== false;
  $('#lore-interval').value = String(state.lore?.intervalMinutes || 30);
  $('#lore-daily-limit').value = String(state.lore?.dailyLimit || 16);
  state.settings.groupLife ||= { enabled: true, frequency: 'normal', dailyLimitBase: 8, allowDuringFocus: true };
  $('#group-life-enabled').checked = state.settings.groupLife.enabled !== false;
  $('#group-life-frequency').value = state.settings.groupLife.frequency || 'normal';
  $('#group-life-daily-limit').value = String(state.settings.groupLife.dailyLimitBase || 8);
  $('#group-life-focus').checked = state.settings.groupLife.allowDuringFocus !== false;
  const groupLimit = effectiveGroupLifeLimit(state);
  $('#group-life-limit-note').textContent = `当前上限 ${groupLimit.total} 个片段 = 基础 ${groupLimit.baseLimit} + 全员平均亲密度奖励 ${groupLimit.trustBonus}（当前平均 ${Math.round(groupLimit.averageTrust)}）`;
  renderCharacterManager();
  renderRelationshipNetwork();
  renderServiceStatus();
}

function quotaPercent(used, limit) {
  if (!Number.isFinite(Number(limit)) || Number(limit) <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(used || 0) / Number(limit)) * 100)));
}

function renderServiceStatus() {
  const card = $('#service-status-card');
  if (!card) return;
  const directSettings = $('#direct-model-settings');
  if (directSettings) directSettings.hidden = serviceStatus?.allowDirectProviderSettings === false;
  const activateButton = $('#service-activate-button');
  const refreshButton = $('#service-refresh-usage');
  if (!serviceStatus) {
    card.innerHTML = '<b>正在读取服务状态…</b><small>本地功能不受影响。</small>';
    activateButton.disabled = true;
    refreshButton.disabled = true;
    return;
  }
  activateButton.disabled = !serviceStatus.proxyConfigured;
  activateButton.textContent = serviceStatus.active ? '更换激活码' : '输入激活码';
  refreshButton.disabled = !serviceStatus.active;
  const quota = serviceUsage?.quota || serviceStatus.quota || null;
  if (!serviceStatus.active) {
    card.innerHTML = `<b>${serviceStatus.required ? '发布服务尚未激活' : '当前使用本地模式'}</b><small>${serviceStatus.proxyConfigured ? '激活后由安全代理调用 DeepSeek，客户端不会保存 API Key。' : '发布代理地址尚未配置。'}</small>`;
    return;
  }
  const label = serviceUsage?.license?.label || serviceStatus.license?.label || '已授权设备';
  if (!quota) {
    card.innerHTML = `<b>DeepSeek 服务已激活</b><small>${escapeHtml(label)} · 点击“刷新额度”查看本月用量。</small>`;
    return;
  }
  const dailyUsed = Number(quota.requestsToday || 0);
  const dailyLimit = Number(quota.dailyRequestLimit || 0);
  const monthlyUsed = Number(quota.tokensThisMonth || 0);
  const monthlyLimit = Number(quota.monthlyTokenLimit || 0);
  card.innerHTML = `<b>DeepSeek 服务已激活</b><small>${escapeHtml(label)}</small>
    <div class="service-meter"><span>今日请求 ${dailyUsed.toLocaleString('zh-CN')} / ${dailyLimit.toLocaleString('zh-CN')}</span><i><em style="width:${quotaPercent(dailyUsed, dailyLimit)}%"></em></i></div>
    <div class="service-meter"><span>本月 Token ${monthlyUsed.toLocaleString('zh-CN')} / ${monthlyLimit.toLocaleString('zh-CN')}</span><i><em style="width:${quotaPercent(monthlyUsed, monthlyLimit)}%"></em></i></div>`;
}

function openActivationDialog() {
  $('#activation-name').value = state?.userProfile?.displayName === '你' ? '' : String(state?.userProfile?.displayName || '');
  $('#activation-name').disabled = Boolean(state?.userProfile?.onboardingComplete);
  $('#activation-code').value = '';
  $('#activation-error').textContent = '';
  $('#activation-later').hidden = Boolean(serviceStatus?.required);
  $('#activation-dialog').hidden = false;
  clickThroughIgnored = false;
  api.setClickThrough?.(false);
  setTimeout(() => ($('#activation-name').value ? $('#activation-code') : $('#activation-name')).focus(), 0);
}

function closeActivationDialog() {
  if (serviceStatus?.required && !serviceStatus?.active) return;
  $('#activation-dialog').hidden = true;
  setTimeout(() => updateClickThrough(), 0);
}

async function refreshServiceUsage({ quiet = false } = {}) {
  if (!serviceStatus?.active) return;
  try {
    serviceUsage = await api.getServiceUsage();
    renderServiceStatus();
    if (!quiet) toast('API 用量已刷新');
  } catch (error) {
    if (!quiet) toast(`额度读取失败：${error.message}`);
  }
}

function renderCharacterManager() {
  const roster = activeRosterIds();
  const enabled = new Set(roster);
  $('#character-roster-count').textContent = `${roster.length} / ${ACTIVE_CHARACTER_LIMIT}`;
  $('#character-roster-list').innerHTML = state.characters.map((character) => {
    const selected = enabled.has(character.id);
    const current = character.id === state.activeCharacterId;
    const disabled = current || (!selected && roster.length >= ACTIVE_CHARACTER_LIMIT);
    return `<label class="character-roster-item ${selected ? 'selected' : ''}">
      <img src="${escapeHtml(character.art || './assets/lan-qingqiu.png')}" alt="">
      <span><b>${escapeHtml(character.name)}</b><small>${current ? '当前陪伴角色' : selected ? '可在桌面快速切换' : '保留在角色库'}</small></span>
      <input type="checkbox" data-roster-character="${escapeHtml(character.id)}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
    </label>`;
  }).join('');
}

function renderRelationshipNetwork() {
  const characterById = Object.fromEntries(state.characters.map((character) => [character.id, character]));
  const seen = new Set();
  const edges = (state.relationships || []).filter((edge) => {
    if (!characterById[edge.sourceId] || !characterById[edge.targetId]) return false;
    const key = `${[edge.sourceId, edge.targetId].sort().join('|')}|${edge.type}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  $('#relationship-network').innerHTML = edges.length ? edges.map((edge) => {
    const source = characterById[edge.sourceId];
    const target = characterById[edge.targetId];
    const fixed = edge.mutable === false;
    return `<article class="relationship-edge"><img src="${escapeHtml(source.art)}" alt=""><span><b>${escapeHtml(source.name)} ↔ ${escapeHtml(target.name)}</b><small>${escapeHtml(RELATION_LABELS[edge.type] || edge.type)}${edge.note ? ` · ${escapeHtml(edge.note)}` : ''}</small></span><img src="${escapeHtml(target.art)}" alt=""><i>${fixed ? '🔒' : `<button type="button" data-relationship-delete="${escapeHtml(edge.id || '')}" aria-label="删除关系">×</button>`}</i></article>`;
  }).join('') : '<div class="todo-empty">还没有角色关系</div>';
  const options = state.characters.map((character) => `<option value="${escapeHtml(character.id)}">${escapeHtml(character.name)}</option>`).join('');
  const sourceValue = $('#relationship-source').value || state.activeCharacterId;
  const targetValue = $('#relationship-target').value || state.characters.find((item) => item.id !== sourceValue)?.id;
  $('#relationship-source').innerHTML = options;
  $('#relationship-target').innerHTML = options;
  $('#relationship-source').value = characterById[sourceValue] ? sourceValue : state.activeCharacterId;
  $('#relationship-target').value = characterById[targetValue] ? targetValue : state.characters.find((item) => item.id !== state.activeCharacterId)?.id;
}

function rescheduleGroupLife() {
  const room = state.groupChat?.rooms?.mirror_lounge;
  if (room?.life) room.life.nextAt = Date.now() + 60_000;
}

function renderModelProfile(id = modelConfig?.activeProviderId || 'openai') {
  const profile = modelConfig?.profiles?.find((item) => item.id === id);
  if (!profile) return;
  $('#model-provider').value = profile.id;
  $('#model-protocol').value = profile.protocol;
  $('#model-protocol').disabled = profile.id !== 'custom';
  $('#model-endpoint').value = profile.endpoint || '';
  $('#model-name').value = profile.model || '';
  const active = modelConfig.activeProviderId === profile.id ? '当前使用' : '尚未切换';
  $('#model-status').textContent = profile.configured ? `${active} · 密钥已安全保存` : `${active} · 需要填写并保存 API Key`;
  const editing = !profile.configured || editingModelKeyFor === profile.id;
  $('#model-key').hidden = !editing;
  $('#model-key-saved').hidden = !profile.configured || editing;
  $('#model-key').placeholder = profile.configured ? '输入新的 API Key' : '输入 API Key';
}

async function renderBackupStatus() {
  try {
    const status = await api.getBackupStatus();
    $('#backup-status').textContent = status.latestAt
      ? `已有 ${status.count} 份备份 · 最近一次 ${new Date(status.latestAt).toLocaleString('zh-CN')}`
      : '还没有本地备份；下一次保存时会自动创建。';
  } catch (error) {
    $('#backup-status').textContent = `备份状态读取失败：${error.message}`;
  }
}

async function applyRestoredState(restored, label) {
  if (!restored || typeof restored !== 'object') throw new Error('备份内容为空');
  await api.createBackup(state);
  state = migrateState(restored);
  ensureProfileSystems(state);
  ensureGroupChat(state);
  if (!archiveDatabaseErrors.length) syncArchiveUnlocks(state, archiveDatabase);
  groupRoomScreen = 'list';
  renderedGroupPresetId = null;
  groupScrollState.clear();
  render();
  await api.publishTodos?.(state.todos);
  await api.saveState(state);
  await renderBackupStatus();
  toast(`${label}已恢复；恢复前的数据也已保存为快照`);
}

function openPanel(name) {
  const [title, subtitle] = panelMeta[name];
  $('#card-title').textContent = title;
  $('#card-subtitle').textContent = subtitle;
  $$('.card-panel').forEach((panel) => panel.classList.toggle('active', panel.id === `${name}-panel`));
  $('#floating-card').classList.add('open');
  $('#floating-card').setAttribute('aria-hidden', 'false');
  api.setCardOpen(true);
  state.profileMetrics ||= { clickCount: 0, dragCount: 0, panelOpenCount: 0, characterVisits: {} };
  state.profileMetrics.panelOpenCount = Number(state.profileMetrics.panelOpenCount || 0) + 1;
  if (name === 'chat') {
    showChatView(currentChatView);
    if (currentChatView === 'conversation' && !$('#chat-input').disabled) setTimeout(() => $('#chat-input').focus(), 150);
    if (currentChatView === 'group' && !$('#group-chat-input').disabled) setTimeout(() => $('#group-chat-input').focus(), 150);
  }
  if (name === 'settings') renderSettings();
  if (name === 'info') showProfileView(currentProfileView);
  refreshAchievements();
  queueSave();
}

function closePanel() {
  $('#floating-card').classList.remove('open');
  $('#floating-card').setAttribute('aria-hidden', 'true');
  api.setCardOpen(false);
}

function closeWindowActionDialog() {
  pendingWindowAction = null;
  $('#window-action-dialog').hidden = true;
  $('#window-action-choice').hidden = false;
  $('#window-action-confirm').hidden = true;
}

function openWindowActionDialog() {
  pendingWindowAction = null;
  $('#window-action-choice').hidden = false;
  $('#window-action-confirm').hidden = true;
  $('#window-action-dialog').hidden = false;
}

function confirmWindowAction(action) {
  pendingWindowAction = action;
  const quitting = action === 'quit';
  $('#window-action-choice').hidden = true;
  $('#window-action-confirm').hidden = false;
  $('#window-confirm-title').textContent = quitting ? '确认关闭整个程序？' : '确认最小化桌宠？';
  $('#window-confirm-copy').textContent = quitting
    ? '关闭后提醒、计时和桌宠都会停止。下次需要重新打开应用。'
    : '桌宠会暂时从桌面消失，但程序仍在运行，可以随时恢复。';
  $('#window-action-commit').textContent = quitting ? '确认关闭' : '确认最小化';
  $('#window-action-commit').classList.toggle('danger', quitting);
}

async function commitWindowAction() {
  const action = pendingWindowAction;
  if (!action) return;
  closeWindowActionDialog();
  if (action === 'quit') {
    if (state.focus.active) pauseActiveFocus('app_quit');
    if (ensureWorkTracking(state).active) recordSmartWorkSession(stopWorkTracking(state, Date.now(), 'app_quit'), '关闭程序前的智能工作记录');
    await api.saveState(state);
    await api.quit();
  } else await api.minimize();
}

function closeUsageStartDialog() {
  $('#usage-start-dialog').hidden = true;
  $('#usage-start-choice').hidden = false;
  $('#usage-start-confirm').hidden = true;
}

function openUsageStartDialog() {
  $('#usage-start-choice').hidden = false;
  $('#usage-start-confirm').hidden = true;
  $('#usage-start-dialog').hidden = false;
}

async function startUsageMonitor() {
  $('#usage-start-commit').disabled = true;
  try {
    const status = await api.startActivityMonitor();
    usageMonitorRunning = Boolean(status.running);
    state.settings.usageMonitorEnabled = true;
    queueSave();
    $('#enable-usage-monitor').textContent = status.running ? '统计启动中…' : '重新尝试启用统计';
    closeUsageStartDialog();
  } catch (error) {
    toast(`无法启动统计：${error.message}`);
  } finally {
    $('#usage-start-commit').disabled = false;
  }
}

function showBondHeart() {
  const heart = $('#bond-heart');
  heart.classList.remove('show');
  void heart.offsetWidth;
  heart.classList.add('show');
  setTimeout(() => heart.classList.remove('show'), 950);
}

function addConversation(role, text) {
  state.conversation[state.activeCharacterId] ||= [];
  const message = { id: crypto.randomUUID(), role, text, createdAt: Date.now() };
  state.conversation[state.activeCharacterId].push(message);
  return message;
}

const waitForTextFrame = (delay) => new Promise((resolve) => setTimeout(resolve, delay));

async function revealFallbackText(text, message, renderMessage) {
  const characters = [...String(text || '')];
  message.text = '';
  for (let index = 0; index < characters.length; index += 2) {
    message.text += characters.slice(index, index + 2).join('');
    renderMessage();
    await waitForTextFrame(24);
  }
}

async function streamIntoMessage(messages, fallbackText, message, renderMessage, { notifyFallback = false } = {}) {
  message.streaming = true;
  renderMessage();
  let streamed = '';
  let usedFallback = false;
  try {
    if (api.streamChat) {
      const result = await api.streamChat({ messages }, (delta) => {
        streamed += delta;
        message.text = streamed;
        renderMessage();
      });
      if (result.offline) {
        usedFallback = true;
        await revealFallbackText(fallbackText, message, renderMessage);
      }
      else if (!streamed && result.text) await revealFallbackText(result.text, message, renderMessage);
      else if (!streamed) {
        usedFallback = true;
        await revealFallbackText(fallbackText, message, renderMessage);
      }
    } else {
      const result = await api.chat({ messages });
      usedFallback = Boolean(result.offline);
      await revealFallbackText(result.offline ? fallbackText : result.text, message, renderMessage);
    }
  } catch {
    usedFallback = true;
    await revealFallbackText(fallbackText, message, renderMessage);
  }
  message.streaming = false;
  message.text = String(message.text || fallbackText).slice(0, 500);
  renderMessage();
  if (usedFallback && notifyFallback) toast('模型暂不可用，已切换为本地角色回复');
  return message.text;
}

function rememberFromText(text) {
  let kind = null;
  if (/我喜欢|我不喜欢|偏好|习惯/.test(text)) kind = 'preference';
  else if (/记住|重要|纪念日|发生了/.test(text)) kind = 'important_event';
  if (!kind) return;
  activeBond().privateMemories.unshift({ id: crypto.randomUUID(), kind, text: text.slice(0, 120), createdAt: Date.now() });
  activeBond().privateMemories = activeBond().privateMemories.slice(0, 30);
}

async function sendChat(rawText) {
  if (state.focus.active && state.focus.phase === 'work') {
    toast('工作计时中，休息阶段才能打字聊天');
    return;
  }
  const text = rawText.trim();
  if (!text) return;
  const characterId = state.activeCharacterId;
  addConversation('user', text);
  renderMessages();
  queueSave();
  dispatch('user_click', { annoyance: 0 });
  const canonicalReply = canonicalIdentityReply(characterId, text);
  const history = state.conversation[characterId].slice(-8).map((item) => ({ role: item.role, content: item.text }));
  const previousAssistantTurns = state.conversation[characterId].filter((item) => item.role === 'assistant').length;
  const assistantMessage = addConversation('assistant', '');
  let fallbackReply = canonicalReply || offlineReply(activeCharacter(), text, 'chat', activeBond().trust);
  const userName = String(state.userProfile.displayName || '').trim();
  if (userName && userName !== '你' && !String(fallbackReply).includes(userName) && previousAssistantTurns % 6 === 0) fallbackReply = `${userName}，${fallbackReply}`;
  const reply = await streamIntoMessage(
    [{ role: 'system', content: buildSystemPrompt(state, characterId) }, ...history],
    fallbackReply,
    assistantMessage,
    renderMessages,
    { notifyFallback: true }
  );
  if (state.activeCharacterId !== characterId) return;
  rememberFromText(text);
  const bondReward = rewardBondInteraction(state, characterId, '陪伴对话', Date.now(), 'chat');
  recordUnlocks(bondReward.unlocked);
  if (bondReward.rewarded) toast('亲密度 +1');
  renderCharacter();
  speak(reply);
  queueSave();
}

function recordUnlocks(unlocked) {
  for (const reward of unlocked) {
    activeBond().privateMemories.unshift({ id: crypto.randomUUID(), kind: 'relationship', text: `关系进展：${reward}`, createdAt: Date.now() });
  }
  if (unlocked.length) toast(`关系进展：${unlocked.join('、')}`);
  const newArchiveIds = archiveDatabaseErrors.length ? [] : syncArchiveUnlocks(state, archiveDatabase);
  const newArchive = archiveEntry(archiveDatabase, newArchiveIds[0]);
  if (newArchive) {
    toast(`新角色档案「${newArchive.title}」已解锁`);
    if (newArchive.unlock_dialogue) speak(newArchive.unlock_dialogue.replace(/^解锁对白\s*/, ''), 7200);
  }
  clearTimeout(milestoneTimer);
  milestoneTimer = setTimeout(presentBondMilestone, newArchive ? 7600 : 900);
}

function presentBondMilestone() {
  const event = (state.bondEvents || []).find((item) => item.characterId === state.activeCharacterId && !item.seenAt);
  if (!event) return;
  event.seenAt = Date.now();
  const bond = state.bonds[event.characterId];
  if (!bond.privateMemories.some((item) => item.milestoneEventId === event.id)) {
    bond.privateMemories.unshift({
      id: crypto.randomUUID(), kind: 'relationship', milestoneEventId: event.id,
      text: `${event.title}：${event.dialogue}`, createdAt: event.createdAt
    });
  }
  speak(event.dialogue, 7200);
  toast(`${event.title} · 特殊对话已解锁`);
  renderMemories();
  queueSave();
}

function rewardAction(kind) {
  const now = Date.now();
  const labels = { hydrate: '记录喝水', move: '记录活动', break: '记录休息' };
  const reminderKeys = { hydrate: 'lastHydrationAt', move: 'lastMovementAt', break: 'lastBreakAt' };
  const reminderKey = reminderKeys[kind];
  const previousReminderAt = Number(state.reminders[reminderKey] || 0);
  if (kind === 'hydrate') { state.reminders.lastHydrationAt = now; setAction('drink'); }
  if (kind === 'move') { state.reminders.lastMovementAt = now; setAction('walk'); }
  if (kind === 'break') { state.reminders.lastBreakAt = now; setAction('sit'); }
  recordActivity(state, kind, labels[kind], now, { previousReminderAt });
  speak(offlineReply(activeCharacter(), kind === 'hydrate' ? '我喝水了' : '我有点累，起来休息了', 'chat', activeBond().trust));
  toast('已加入今天的生活记录');
  render(); queueSave();
}

function undoLatestLifeRecord() {
  const button = $('#life-undo');
  const entryId = button.dataset.entryId;
  const index = (state.activityLog || []).findIndex((entry) => entry.id === entryId);
  if (index < 0) return;
  const entry = state.activityLog[index];
  if (!['hydrate', 'move', 'break'].includes(entry.type) || Date.now() - Number(entry.createdAt || 0) > 120000) {
    toast('这条记录已经不能撤销了');
    renderDailyActivity();
    return;
  }
  state.activityLog.splice(index, 1);
  const reminderKeys = { hydrate: 'lastHydrationAt', move: 'lastMovementAt', break: 'lastBreakAt' };
  state.reminders[reminderKeys[entry.type]] = Number(entry.previousReminderAt || 0);
  toast('已撤销刚才的生活记录');
  render();
  queueSave();
}

function switchCharacter(characterId) {
  if (!activeRosterIds().includes(characterId)) return;
  const next = state.characters.find((item) => item.id === characterId);
  if (!next || next.id === state.activeCharacterId) return;
  state.activeCharacterId = next.id;
  state.settings.pinnedCharacterId = next.id;
  state.settings.characterRotationEnabled = false;
  currentArchiveEntryId = null;
  state.profileMetrics ||= { clickCount: 0, dragCount: 0, panelOpenCount: 0, characterVisits: {} };
  state.profileMetrics.characterVisits ||= {};
  state.profileMetrics.characterVisits[next.id] ||= Date.now();
  state.bonds[next.id] ||= { characterId: next.id, trust: 0, mood: 'calm', privateMemories: [], unlockedRewards: [], unlockedMilestones: [], lastInteractionAt: Date.now() };
  machine = new RoleStateMachine('look');
  render();
  speak(fixedLine('app_started', activeBond().trust, Math.random(), activeCharacter().id));
  queueSave();
}

function checkRoleLife() {
  const now = new Date();
  if (machine.expired()) {
    const next = autonomousActivity({ hour: now.getHours(), mode: state.mode, trust: activeBond().trust });
    setAction(next.action, next.expression);
  }
  if ((now.getHours() >= 23 || now.getHours() < 5) && machine.action !== 'sleepy' && !state.focus.active) {
    if (dispatch('late_night')) speak(fixedLine('late_night', activeBond().trust, Math.random(), activeCharacter().id), 5500);
  }
}

function taskReminderText(reminder) {
  const title = reminder.todo.title;
  const urgency = reminder.kind === 'overdue' ? '已经逾期' : reminder.kind === 'soon' ? '一小时内到期' : '今天到期';
  const stage = trustStage(activeBond().trust) - 1;
  const templates = {
    lan_qingqiu: [
      `${urgency}：${title}。先确认下一步。`,
      `${title}${urgency === '已经逾期' ? '已经逾期了' : `会在${urgency.replace('到期', '')}到期`}。需要我陪你拆开吗？`,
      `${title}，${urgency}。别一个人硬扛，我们先处理最小的一步。`
    ],
    lin_cang: [
      `时间条件更新：${title}${urgency}。`,
      `${title}${urgency}。先检查真正的阻塞点。`,
      `${title}${urgency}。给我一点上下文，我陪你一起判断。`
    ],
    karlie_bernadotte: [
      `${title}${urgency}。该打破僵局了。`,
      `提醒一下：${title}${urgency}。要不要换条更聪明的路线？`,
      `${title}${urgency}。来，我们一起把这局拿下。`
    ],
    xu_tuan: [
      `${title}${urgency}。请调整优先级。`,
      `${title}${urgency}。先处理风险最高的一步。`,
      `${title}${urgency}。其余事项我替你守住，先做这一项。`
    ],
    ji_fengzhi: [
      `${title}${urgency}。风向变了，先看一眼。`,
      `${title}${urgency}。别急着硬闯，先找最顺手的入口。`,
      `${title}${urgency}。我把线索留在这儿，我们一起拆第一步。`
    ],
    shiliu: [
      `${title}${urgency}。这次别让截止时间替你写结局。`,
      `${title}${urgency}。先拆掉最碍事的那个前提。`,
      `${title}${urgency}。来，麻烦分我一点，我们换条路。`
    ],
    thirty_seven: [
      `${title}${urgency}。调整路线。`,
      `${title}${urgency}。先做最有效的一步。`,
      `${title}${urgency}。我看着出口，你先处理这一项。`
    ]
  };
  return (templates[activeCharacter().id] || templates.lan_qingqiu)[stage];
}

function checkReminders() {
  const scheduled = state.settings.characterRotationEnabled ? scheduledCharacter(state) : null;
  if (scheduled && activeRosterIds().includes(scheduled) && scheduled !== state.activeCharacterId) {
    state.activeCharacterId = scheduled;
    machine = new RoleStateMachine('idle');
    render();
  }
  if (!state.reminders.paused && !isQuietTime(state.reminders.global)) {
    const now = Date.now();
    const today = localDateKey(now);
    const sentToday = state.reminders.sentDate === today ? state.reminders.sentToday : 0;
    const intervalElapsed = now - state.reminders.lastSentAt >= state.reminders.global.minIntervalMinutes * 60_000;
    const canInterrupt = intervalElapsed && sentToday < state.reminders.global.dailyReminderLimit;
    const taskReminder = canInterrupt ? dueTodoReminder(state, now) : null;
    if (taskReminder) {
      taskReminder.todo.lastRemindedAt = now;
      setAction('look', 'concerned');
      speak(taskReminderText(taskReminder), 6500);
      markReminderSent(state, now);
      queueSave();
      return;
    }
  }
  const kind = dueReminder(state);
  if (kind) {
    const event = kind === 'hydration' ? 'hydration_due' : 'sedentary_due';
    if (dispatch(event)) speak(fixedLine(event, activeBond().trust, Math.random(), activeCharacter().id), 6000);
    markReminderSent(state);
    queueSave();
  }
}

function completeFocus(automatic = false) {
  if (state.focus.paused) {
    clearPausedFocus(state);
    playTimerSound('end');
    speak('这一轮已经结束，暂停前的有效时间已经保存。');
    render(); queueSave();
    return;
  }
  if (!state.focus.active) return;
  const elapsedMs = Math.max(0, Date.now() - state.focus.startedAt);
  const durationMs = elapsedMs;
  const phase = state.focus.phase;
  const linkedTodo = state.focus.linkedTodoId ? state.todos.find((todo) => todo.id === state.focus.linkedTodoId) : null;
  state.focus.active = false;
  state.focus.accumulatedElapsedMs = 0;
  state.focus.startedAt = null;
  state.focus.endsAt = null;
  if (phase === 'work' && durationMs >= 1000) {
    recordActivity(state, 'focus', linkedTodo ? `处理待办：${linkedTodo.title}` : '工作计时', Date.now(), { durationMs, timerMode: state.focus.timerMode, todoId: linkedTodo?.id || null, todoTitle: linkedTodo?.title || null });
    state.deviceBondPool ||= { workSeconds: 0, keyCount: 0 };
    state.deviceBondPool.workSeconds += Math.floor(durationMs / 1000);
  }
  if (phase === 'rest') recordActivity(state, 'break', '番茄钟休息', Date.now(), { durationMs });
  dispatch('focus_ended');
  if (automatic && state.focus.timerMode === 'countdown' && state.settings.timerAutoCycle) {
    const nextPhase = phase === 'work' ? 'rest' : 'work';
    const duration = nextPhase === 'work' ? state.settings.workMinutes : state.settings.restMinutes;
    const now = Date.now();
    state.focus.phase = nextPhase;
    state.focus.durationMinutes = duration;
    state.focus.active = true;
    state.focus.paused = false;
    state.focus.startedAt = now;
    state.focus.endsAt = now + duration * 60_000;
    state.focus.cycleCount = (state.focus.cycleCount || 0) + (nextPhase === 'work' ? 1 : 0);
    state.mode = nextPhase;
    playTimerSound('switch');
    if (nextPhase === 'work') {
      dispatch('focus_started');
      speak(`${duration} 分钟工作开始。先处理最重要的一步。`);
    } else {
      setAction('sit');
      speak(`这一轮完成了。休息 ${duration} 分钟，现在可以聊天。`);
    }
  } else {
    state.focus.linkedTodoId = null;
    playTimerSound('end');
    speak(phase === 'work' ? '计时结束。工作时长已经记下了。' : '休息结束了。');
  }
  render(); queueSave();
}

function toggleFocus() {
  if (state.focus.paused) { completeFocus(false); setAction('sit'); return; }
  if (state.focus.active) {
    completeFocus(false);
    setAction('sit');
    return;
  } else {
    const duration = Number($('#focus-duration').value);
    const now = Date.now();
    if (state.focus.phase === 'work' && ensureWorkTracking(state).active) {
      recordSmartWorkSession(stopWorkTracking(state, now, 'switched_to_focus'), '切换至专注计时前的工作');
    }
    state.mode = state.focus.phase;
    state.focus = { ...state.focus, active: true, paused: false, pausedAt: null, pauseReason: '', pausedRemainingMs: null, accumulatedElapsedMs: 0, durationMinutes: duration, startedAt: now, endsAt: state.focus.timerMode === 'countdown' ? now + duration * 60000 : null, linkedTodoId: null };
    playTimerSound('start');
    if (state.focus.phase === 'work') {
      dispatch('focus_started');
      speak(`${fixedLine('focus_started', activeBond().trust, Math.random(), activeCharacter().id)} 工作期间先不打字聊天。`);
    } else {
      setAction('sit');
      speak('休息计时开始。现在可以和我说话。');
    }
  }
  renderFocus(); queueSave();
}

function startTodoFocus(todoId) {
  const todo = state.todos.find((item) => item.id === todoId);
  if (!todo || todo.completed) return;
  if (state.focus.active || state.focus.paused) {
    if (state.focus.linkedTodoId === todo.id) { completeFocus(false); setAction('sit'); }
    else toast(state.focus.paused ? '请先处理暂停中的计时，再开始另一项待办' : '请先结束当前计时，再开始另一项待办');
    return;
  }
  const now = Date.now();
  if (ensureWorkTracking(state).active) recordSmartWorkSession(stopWorkTracking(state, now, 'switched_to_todo'), '切换至待办前的工作');
  state.mode = 'work';
  state.focus = {
    ...state.focus,
    phase: 'work',
    active: true,
    paused: false,
    pausedAt: null,
    pauseReason: '',
    pausedRemainingMs: null,
    accumulatedElapsedMs: 0,
    durationMinutes: state.settings.workMinutes || 25,
    startedAt: now,
    endsAt: state.focus.timerMode === 'countdown' ? now + (state.settings.workMinutes || 25) * 60_000 : null,
    linkedTodoId: todo.id
  };
  playTimerSound('start');
  dispatch('focus_started');
  speak(`开始处理“${todo.title.slice(0, 28)}”。先把第一步做完。`, 5200);
  render(); queueSave();
}

async function executeDesktopAction(action) {
  try { await api.executeAction(action); toast('已打开'); } catch (error) { toast(`无法执行：${error.message}`); }
}

function exportCharacter() {
  const character = activeCharacter();
  const blob = new Blob([JSON.stringify(character, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = `${character.id}.character.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function installCharacter(character) {
  const errors = validateCharacterPackage(character, state.characters.map((item) => item.id));
  if (errors.length) throw new Error(errors.join('；'));
  state.characters.push(character);
  state.bonds[character.id] = { characterId: character.id, trust: 0, mood: 'calm', privateMemories: [], unlockedRewards: [], unlockedMilestones: [], lastInteractionAt: Date.now() };
  state.bondProgress[character.id] = { date: localDateKey(), gainedToday: 0, dailyLimit: BOND_DAILY_LIMIT, sources: {} };
  state.conversation[character.id] = [];
  const roster = activeRosterIds();
  if (roster.length < ACTIVE_CHARACTER_LIMIT) state.settings.enabledCharacterIds = [...roster, character.id];
  render();
  queueSave();
}

async function importCharacter(file) {
  try {
    const character = JSON.parse(await file.text());
    installCharacter(character);
    toast(`已导入 ${character.name}`);
  } catch (error) { toast(`导入失败：${error.message}`); }
}

function handlePetClick() {
  const now = Date.now();
  recentClicks = recentClicks.filter((time) => now - time < 7000);
  recentClicks.push(now);
  state.profileMetrics ||= { clickCount: 0, dragCount: 0, panelOpenCount: 0, characterVisits: {} };
  state.profileMetrics.clickCount = Number(state.profileMetrics.clickCount || 0) + 1;
  const characterElement = $('#character');
  characterElement.classList.remove('is-poked');
  void characterElement.offsetWidth;
  characterElement.classList.add('is-poked');
  setTimeout(() => characterElement.classList.remove('is-poked'), 520);
  const annoyance = recentClicks.length >= 5 ? 4 : recentClicks.length >= 3 ? 2 : 0;
  if (recentClicks.length >= 5) state.profileMetrics.rapidPokeUnlocked = true;
  dispatch('user_click', { annoyance });
  if (annoyance >= 3) speak(fixedLine('annoyed', activeBond().trust, Math.random(), activeCharacter().id));
  else if (annoyance >= 2) speak('……我知道你在。');
  else speak(offlineReply(activeCharacter(), '你好', 'chat', activeBond().trust));
  const bondReward = rewardBondInteraction(state, state.activeCharacterId, '点击互动', now, 'click');
  recordUnlocks(bondReward.unlocked);
  if (bondReward.rewarded) {
    showBondHeart();
    toast('亲密度 +1');
  }
  refreshAchievements();
  renderCharacter(); queueSave();
}

function bindPetInteraction() {
  const character = $('#character');
  character.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !pointHitsCharacterArt(event.clientX, event.clientY)) return;
    petDrag = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      lastX: event.screenX,
      lastY: event.screenY,
      moved: false,
      canDrag: !state.settings.positionLocked
    };
    character.setPointerCapture?.(event.pointerId);
  });
  character.addEventListener('pointermove', (event) => {
    if (!petDrag || petDrag.pointerId !== event.pointerId || !petDrag.canDrag) return;
    const totalX = event.screenX - petDrag.startX;
    const totalY = event.screenY - petDrag.startY;
    if (!petDrag.moved && Math.hypot(totalX, totalY) < 4) return;
    petDrag.moved = true;
    const deltaX = event.screenX - petDrag.lastX;
    const deltaY = event.screenY - petDrag.lastY;
    petDrag.lastX = event.screenX;
    petDrag.lastY = event.screenY;
    if (deltaX || deltaY) api.moveWindowBy(deltaX, deltaY);
    event.preventDefault();
  });
  const finishDrag = (event, cancelled = false) => {
    if (!petDrag || petDrag.pointerId !== event.pointerId) return;
    const wasMoved = petDrag.moved;
    if (wasMoved) {
      dispatch('user_drag');
      state.profileMetrics ||= { clickCount: 0, dragCount: 0, panelOpenCount: 0, characterVisits: {} };
      state.profileMetrics.dragCount = Number(state.profileMetrics.dragCount || 0) + 1;
      api.finishWindowMove?.().then(() => toast('位置已吸附并保存')).catch(() => toast('位置保存失败'));
      refreshAchievements();
      renderProfile();
      queueSave();
    }
    if (character.hasPointerCapture?.(event.pointerId)) character.releasePointerCapture(event.pointerId);
    petDrag = null;
    if (!wasMoved && !cancelled) handlePetClick();
  };
  character.addEventListener('pointerup', finishDrag);
  character.addEventListener('pointercancel', (event) => finishDrag(event, true));
  $('#pet-interact').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handlePetClick();
  });
}

function ambientLines() {
  const stage = trustStage(activeBond().trust);
  const characterLines = {
    lan_qingqiu: {
      read: ['这份报告的资源安排还有漏洞。', '我先把这里看完。'], work: ['我在整理观澜台的事项。', '这份协调方案还差最后一段。'], sleepy: ['已经很晚了。别再开新任务。', '我也该把报告合上了。'], sit: ['偶尔什么都不做也没关系。', '苍苍发来一份新菜谱，我在考虑成功率。'], idle: ['你先忙，我也有自己的事。', '今天的进度还顺利吗？']
    },
    lin_cang: {
      read: ['这组记录的前后关系有些意思。', '我再核对一遍数据。'], work: ['先别打断，我快找到规律了。', '这里应该再补一个对照。'], sleepy: ['困意会放大误差。该休息了。', '已经很晚了吗？'], sit: ['暂停观察也是观察的一部分。', '擎秋发来的菜谱……变量有点多。'], idle: ['我在想刚才的数据。', '需要我的时候再叫我。']
    },
    karlie_bernadotte: {
      read: ['这条规定是谁写的？漏洞多得很有创意。', '战报的第三页比前两页诚实。'], work: ['我在试一条不按常规走的路线。', '这个僵局还没资格让我认输。'], sleepy: ['好吧，睡意这一局占上风。', '太晚了。撤退也是战术。'], sit: ['休息五分钟，不算向任务投降。', '徐湍刚才的吐槽只有六个字，杀伤力不错。'], idle: ['你忙你的，我在找点有趣的事。', '今天有没有哪条蠢规则需要拆？']
    },
    xu_tuan: {
      read: ['这组参数的长期风险偏高。', '我再检查一次冗余设计。'], work: ['武装系统还有一处需要校准。', '当前方案可行，但备用路径不足。'], sleepy: ['继续工作的收益已经很低。', '时间太晚。应该停止。'], sit: ['暂时没有必须立即处理的风险。', '卡尔利的第三套方案……意外地可行。'], idle: ['我在。需要时直接说。', '当前一切稳定，不必急。']
    },
    ji_fengzhi: {
      read: ['这件旧物的来路，比卖家讲的有意思。', '蓝色本子里的推导还差一页。'], work: ['我在整理新到的东西。', '这份委托的风向有点微妙。'], sleepy: ['店该打烊了，人也该休息。', '太晚了。剩下的线索明天看。'], sit: ['今天不算卦，只喝点东西。', '林苍那份理论，过程还是一样大胆。'], idle: ['你忙。我看看今天有什么新鲜事。', '需要换个角度时再叫我。']
    },
    shiliu: {
      read: ['这段歌词还缺一个真实的停顿。', '他们又想把不完美修掉。没门。'], work: ['我在改一段新旋律。', '舞台方案要听我的，不听包装部门的。'], sleepy: ['困了就承认，没什么丢人的。', '很晚了。今天不必继续表演坚持。'], sit: ['普通生活挺好，尤其是不用交报告的部分。', '37 找的那条看日出路线，还算不错。'], idle: ['你做你的。我听一会儿周围的声音。', '今天有什么不合理的规则？']
    },
    thirty_seven: {
      read: ['路线图没问题，备用出口还差一个。', '这份任务说明写得太长。'], work: ['我在调一处机械细节。', '车况稳定，再检查一遍轮胎。'], sleepy: ['该进站了。', '太晚。继续没有收益。'], sit: ['暂时没事。我就在这儿。', '石榴说想再看一次海。路线已经存了。'], idle: ['我在。需要就说。', '当前路线畅通，不用急。']
    }
  };
  const byAction = characterLines[activeCharacter().id] || characterLines.lan_qingqiu;
  const lines = byAction[machine.action] || byAction.idle;
  const intimate = {
    lan_qingqiu: '不用一直确认。我没有要离开。',
    lin_cang: '你在旁边时，我比较容易保持专注。',
    karlie_bernadotte: '你在的话，连等待都没那么无聊。',
    xu_tuan: '你在这里。很好。',
    ji_fengzhi: '你在这儿，别的新鲜事好像也没那么值得追了。再靠近一点？我保证只看，不算。',
    shiliu: '你看到的是真实版本。这样很好。',
    thirty_seven: '路线给你留着。想走时直接说。'
  };
  return stage === 3 ? [...lines, intimate[activeCharacter().id]].filter(Boolean) : lines;
}

function scheduleAmbientSpeech() {
  const delay = 75_000 + Math.random() * 105_000;
  setTimeout(() => {
    const cardOpen = $('#floating-card').classList.contains('open');
    const quiet = state.reminders.paused || cardOpen || isQuietTime(state.reminders.global) || $('#speech').classList.contains('visible');
    if (!quiet) {
      const recall = selectLoreRecall(loreDatabase, state, activeCharacter().id);
      if (recall) {
        speak(recall.lines.join(' '), 6200);
        recordLoreRecall(state, recall);
        queueSave();
      } else {
        const lines = ambientLines();
        speak(lines[Math.floor(Math.random() * lines.length)], 4200);
      }
    }
    scheduleAmbientSpeech();
  }, delay);
}

function bindEvents() {
  document.addEventListener('mousemove', (event) => {
    lastPointer = { x: event.clientX, y: event.clientY };
    updateClickThrough(event.clientX, event.clientY);
  }, { passive: true, capture: true });
  window.addEventListener('blur', () => {
    clickThroughIgnored = true;
    api.setClickThrough?.(true);
  });
  $('#character-art').addEventListener('load', () => {
    refreshCharacterHitMap();
    updateClickThrough();
  });
  document.addEventListener('pointerdown', () => noteLoreActivity(state), { passive: true });
  document.addEventListener('keydown', () => noteLoreActivity(state), { passive: true });
  $$('[data-open-panel]').forEach((button) => button.addEventListener('click', () => openPanel(button.dataset.openPanel)));
  $('#todo-widget-toggle').addEventListener('click', () => api.toggleTodoWidget?.().catch((error) => toast(`无法切换待办小组件：${error.message}`)));
  $$('[data-chat-view]').forEach((button) => button.addEventListener('click', () => showChatView(button.dataset.chatView)));
  $('#group-room-presets').addEventListener('click', (event) => {
    const button = event.target.closest('[data-group-preset]');
    if (!button) return;
    openGroupRoom(state, button.dataset.groupPreset);
    if (!groupScrollState.has(button.dataset.groupPreset)) groupScrollState.set(button.dataset.groupPreset, { top: Number.MAX_SAFE_INTEGER, follow: true });
    groupRoomScreen = 'chat';
    renderGroupChat();
    queueSave();
    if (!$('#group-chat-input').disabled) $('#group-chat-input').focus();
  });
  $('#group-room-back').addEventListener('click', () => { groupRoomScreen = 'list'; renderGroupChat(); queueSave(); });
  $('#group-messages').addEventListener('scroll', (event) => {
    const room = activeGroupRoom(state);
    if (!room) return;
    const element = event.currentTarget;
    groupScrollState.set(room.presetId, {
      top: element.scrollTop,
      follow: element.scrollHeight - element.clientHeight - element.scrollTop < 18
    });
  }, { passive: true });
  $('#character-archive-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-archive-entry]:not(:disabled)');
    if (button) openCharacterArchiveEntry(button.dataset.archiveEntry);
  });
  $('#character-archive-reader').addEventListener('click', (event) => {
    if (event.target.closest('[data-archive-back]')) closeCharacterArchiveReader();
  });
  $('#close-card').addEventListener('click', closePanel);
  $('#hide-button').addEventListener('click', openWindowActionDialog);
  $('#position-lock').addEventListener('click', () => {
    state.settings.positionLocked = !state.settings.positionLocked;
    renderPositionLock();
    toast(state.settings.positionLocked ? '位置已锁定；立绘区域现在会穿透点击' : '位置已解锁；可以拖动桌宠');
    queueSave();
    setTimeout(() => updateClickThrough(), 0);
  });
  $('#window-action-choice').addEventListener('click', (event) => {
    const button = event.target.closest('[data-window-action]');
    if (button) confirmWindowAction(button.dataset.windowAction);
  });
  $('#window-action-cancel').addEventListener('click', closeWindowActionDialog);
  $('#window-action-back').addEventListener('click', openWindowActionDialog);
  $('#window-action-commit').addEventListener('click', commitWindowAction);
  $('#window-action-dialog').addEventListener('click', (event) => {
    if (event.target === $('#window-action-dialog')) closeWindowActionDialog();
  });
  $('#usage-start-cancel').addEventListener('click', closeUsageStartDialog);
  $('#usage-start-next').addEventListener('click', () => {
    $('#usage-start-choice').hidden = true;
    $('#usage-start-confirm').hidden = false;
  });
  $('#usage-start-back').addEventListener('click', openUsageStartDialog);
  $('#usage-start-commit').addEventListener('click', startUsageMonitor);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#window-action-dialog').hidden) closeWindowActionDialog();
    if (event.key === 'Escape' && !$('#usage-start-dialog').hidden) closeUsageStartDialog();
  });
  $('#character-switcher').addEventListener('click', (event) => {
    const button = event.target.closest('[data-character-id]');
    if (button) switchCharacter(button.dataset.characterId);
  });
  $('#character-roster-list').addEventListener('change', (event) => {
    const input = event.target.closest('[data-roster-character]');
    if (!input) return;
    const characterId = input.dataset.rosterCharacter;
    const roster = activeRosterIds();
    if (input.checked) {
      if (roster.length >= ACTIVE_CHARACTER_LIMIT) { input.checked = false; toast(`出场阵容最多 ${ACTIVE_CHARACTER_LIMIT} 位`); return; }
      state.settings.enabledCharacterIds = [...roster, characterId];
    } else {
      if (characterId === state.activeCharacterId) { input.checked = true; toast('当前陪伴角色不能移出阵容，请先切换角色'); return; }
      if (roster.length <= 1) { input.checked = true; toast('至少需要保留一位出场角色'); return; }
      state.settings.enabledCharacterIds = roster.filter((id) => id !== characterId);
    }
    renderCharacterSwitcher(); renderCharacterManager(); queueSave();
  });
  $('#create-character-entry').addEventListener('click', async () => {
    try { await api.openCharacterWorkshop(); }
    catch (error) { toast(`无法打开角色工坊：${error.message}`); }
  });
  $('#import-character-roster').addEventListener('change', (event) => event.target.files[0] && importCharacter(event.target.files[0]));
  $('#save-current-character').addEventListener('click', async () => {
    state.settings.pinnedCharacterId = state.activeCharacterId;
    state.settings.characterRotationEnabled = false;
    try {
      await api.saveState(state);
      renderCharacterSwitcher();
      toast(`已记住 ${activeCharacter().name}，不会再自动换回默认角色`);
    } catch (error) { toast(`保存失败：${error.message}`); }
  });
  $$('[data-redeem-currency]').forEach((button) => button.addEventListener('click', () => {
    const currency = button.dataset.redeemCurrency;
    const result = redeemDeviceBond(state, state.activeCharacterId, Date.now(), currency);
    if (!result.rewarded) {
      const message = result.reason === 'daily_limit'
        ? '今天已经用代币兑换过亲密度了，明天再来'
        : '工作计时代币还不够兑换下一点亲密度';
      toast(message);
      renderBondProgress();
      return;
    }
    recordUnlocks(result.unlocked);
    showBondHeart();
    toast('亲密度 +1 · 工作计时代币余额已扣除');
    renderCharacter();
    queueSave();
  }));
  bindPetInteraction();
  $('#chat-form').addEventListener('submit', (event) => { event.preventDefault(); const input = $('#chat-input'); sendChat(input.value); input.value = ''; });
  $('#group-chat-form').addEventListener('submit', (event) => { event.preventDefault(); const input = $('#group-chat-input'); const text = input.value; input.value = ''; sendGroupChat(text); });
  $$('[data-quick]').forEach((button) => button.addEventListener('click', () => sendChat(button.dataset.quick)));
  $$('[data-action]').forEach((button) => button.addEventListener('click', () => rewardAction(button.dataset.action)));
  $('#life-undo').addEventListener('click', undoLatestLifeRecord);
  $('#todo-input').addEventListener('keydown', (event) => {
    if (event.key === ' ' && !event.isComposing && event.target.selectionStart === event.target.value.length && event.target.value.trim()) {
      event.preventDefault();
      openTodoDatePicker();
    }
  });
  $('#todo-date-options').addEventListener('click', (event) => {
    const button = event.target.closest('[data-todo-date]');
    if (!button) return;
    selectedTodoDate = button.dataset.todoDate;
    renderTodoDatePicker();
  });
  $('#confirm-todo-due').addEventListener('click', () => {
    if (!selectedTodoDate) selectedTodoDate = localDateKey();
    setTodoDue(selectedTodoDate);
  });
  $('#todo-no-due').addEventListener('click', clearTodoDue);
  $('#todo-due-badge').addEventListener('click', openTodoDatePicker);
  $('#todo-form').addEventListener('submit', (event) => {
    event.preventDefault(); const input = $('#todo-input'); const title = input.value.trim(); if (!title) return;
    const dueAt = $('#todo-due').value ? new Date($('#todo-due').value).toISOString() : null;
    state.todos.unshift({ id: crypto.randomUUID(), title, dueAt, lastRemindedAt: 0, completed: false, createdAt: Date.now(), completedAt: null });
    input.value = ''; clearTodoDue(); renderTodos(); publishTodos(); queueSave();
  });
  $('#agenda-today').addEventListener('click', () => {
    agendaDate = localDateKey();
    const today = dateFromKey(agendaDate);
    usageCalendarMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    renderTodos();
    renderDailyActivity();
  });
  $('#today-start-primary').addEventListener('click', () => {
    const todo = agendaSummary(state).primaryTodo;
    if (todo) startTodoFocus(todo.id);
  });
  $('#today-close-day').addEventListener('click', () => {
    const summary = agendaSummary(state);
    const previous = (state.activityLog || []).find((entry) => entry.type === 'daily_review' && localDateKey(entry.createdAt) === summary.dateKey);
    if (!previous) recordActivity(state, 'daily_review', '今日收尾', Date.now(), { completedCount: summary.completedCount, remainingCount: summary.openCount, workMinutes: summary.workMinutes });
    setAction('sit');
    const ending = summary.openCount ? `还有 ${summary.openCount} 件留到之后，我们不用今晚全部解决。` : '待办已经清空，可以安心休息。';
    speak(`今天完成了 ${summary.completedCount} 件，记录工作 ${summary.workMinutes} 分钟。${ending}`, 7200);
    toast(previous ? '今天已经收过尾了，我再陪你回顾一次' : '今日记录已收尾');
    render(); queueSave();
  });
  $('#week-review-prev').addEventListener('click', () => {
    const shown = startOfWeek(weekReviewAnchor);
    shown.setDate(shown.getDate() - 7);
    weekReviewAnchor = shown.getTime();
    renderWeeklyReview();
  });
  $('#week-review-current').addEventListener('click', () => {
    weekReviewAnchor = Date.now();
    renderWeeklyReview();
  });
  $('#week-review-next').addEventListener('click', () => {
    const shown = startOfWeek(weekReviewAnchor);
    const current = startOfWeek();
    shown.setDate(shown.getDate() + 7);
    weekReviewAnchor = Math.min(shown.getTime(), current.getTime());
    renderWeeklyReview();
  });
  $('#week-review-days').addEventListener('click', (event) => {
    const button = event.target.closest('[data-week-date]');
    if (!button) return;
    agendaDate = button.dataset.weekDate;
    const selected = dateFromKey(agendaDate);
    usageCalendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
    renderTodos();
    renderDailyActivity();
    toast(`已切换到 ${selected.getMonth() + 1} 月 ${selected.getDate()} 日的记录`);
  });
  $('#usage-month-prev').addEventListener('click', () => {
    usageCalendarMonth = new Date(usageCalendarMonth.getFullYear(), usageCalendarMonth.getMonth() - 1, 1);
    renderUsageCalendar();
  });
  $('#usage-month-next').addEventListener('click', () => {
    usageCalendarMonth = new Date(usageCalendarMonth.getFullYear(), usageCalendarMonth.getMonth() + 1, 1);
    renderUsageCalendar();
  });
  $('#usage-calendar-days').addEventListener('click', (event) => {
    const button = event.target.closest('[data-usage-date]:not(:disabled)');
    if (!button) return;
    agendaDate = button.dataset.usageDate;
    renderTodos();
    renderDailyActivity();
  });
  $('#todo-list').addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-todo-toggle]'); const remove = event.target.closest('[data-todo-delete]'); const start = event.target.closest('[data-todo-start]');
    if (start) { startTodoFocus(start.dataset.todoStart); return; }
    if (toggle) {
      const todo = state.todos.find((item) => item.id === toggle.dataset.todoToggle); if (!todo) return;
      if (!todo.completed && (state.focus.active || state.focus.paused) && state.focus.linkedTodoId === todo.id) completeFocus(false);
      todo.completed = !todo.completed; todo.completedAt = todo.completed ? Date.now() : null;
      if (todo.completed) {
        recordActivity(state, 'task', `完成待办：${todo.title}`, todo.completedAt, { todoId: todo.id });
        dispatch('task_completed'); speak(fixedLine('task_completed', activeBond().trust, Math.random(), activeCharacter().id));
      }
    }
    if (remove) {
      if ((state.focus.active || state.focus.paused) && state.focus.linkedTodoId === remove.dataset.todoDelete) completeFocus(false);
      state.todos = state.todos.filter((item) => item.id !== remove.dataset.todoDelete);
    }
    render(); publishTodos(); queueSave();
  });
  $('#focus-toggle').addEventListener('click', toggleFocus);
  $('#focus-duration').addEventListener('change', (event) => {
    state.focus.durationMinutes = Number(event.target.value);
    if (state.focus.phase === 'work') state.settings.workMinutes = state.focus.durationMinutes;
    else state.settings.restMinutes = state.focus.durationMinutes;
    renderFocus(); queueSave();
  });
  $$('[data-timer-mode]').forEach((button) => button.addEventListener('click', () => { if (state.focus.active || state.focus.paused) return; state.focus.timerMode = button.dataset.timerMode; renderFocus(); queueSave(); }));
  $$('[data-focus-phase]').forEach((button) => button.addEventListener('click', () => {
    if (state.focus.active || state.focus.paused) return;
    state.focus.phase = button.dataset.focusPhase;
    state.focus.durationMinutes = state.focus.phase === 'work' ? state.settings.workMinutes : state.settings.restMinutes;
    renderFocus(); queueSave();
  }));
  $('#save-routine').addEventListener('click', () => {
    state.reminders.global = { quietStart: $('#quiet-start').value, quietEnd: $('#quiet-end').value, minIntervalMinutes: Math.max(15, Math.min(180, Number($('#min-interval').value))), dailyReminderLimit: Math.max(1, Math.min(30, Number($('#daily-limit').value))) };
    toast('提醒设置已保存'); queueSave();
  });
  $$('[data-desktop]').forEach((button) => button.addEventListener('click', () => executeDesktopAction(JSON.parse(button.dataset.desktop))));
  $$('[data-profile-view]').forEach((button) => button.addEventListener('click', () => showProfileView(button.dataset.profileView)));
  $('#info-panel').addEventListener('click', (event) => {
    const jump = event.target.closest('[data-profile-jump]');
    if (jump) { showProfileView(jump.dataset.profileJump); return; }
    const filter = event.target.closest('[data-achievement-filter]');
    if (filter) { currentAchievementFilter = filter.dataset.achievementFilter; renderProfile(); return; }
    const collectibleButton = event.target.closest('[data-collectible]');
    if (!collectibleButton) return;
    const item = COLLECTIBLES.find((entry) => entry.id === collectibleButton.dataset.collectible);
    if (!item) return;
    if (collectibleButton.dataset.collectibleAction === 'buy') {
      const result = purchaseCollectible(state, item.id);
      if (!result.ok) { toast(result.reason === 'insufficient' ? '按键代币还不够' : '暂时无法购买'); return; }
      toast(`已获得：${item.name}`);
      refreshAchievements();
    } else if (item.type === 'theme') state.collection.equippedTheme = item.id;
    else if (item.type === 'prop') state.collection.equippedProp = state.collection.equippedProp === item.id ? null : item.id;
    else if (item.type === 'title') state.collection.currentTitle = state.collection.currentTitle === item.name ? '' : item.name;
    renderCharacter(); queueSave();
  });
  $('#edit-profile-name').addEventListener('click', () => {
    const editor = $('#profile-name-editor');
    editor.hidden = false;
    $('#profile-name-input').value = state.userProfile.displayName === '你' ? '' : state.userProfile.displayName;
    renderProfile();
    $('#profile-name-input').focus();
  });
  $('#profile-name-cancel').addEventListener('click', () => { $('#profile-name-editor').hidden = true; });
  $('#profile-name-editor').addEventListener('submit', (event) => {
    event.preventDefault();
    const result = renameUserProfile(state, $('#profile-name-input').value);
    if (!result.ok) {
      const message = { insufficient: `还需要 ${result.cost.toLocaleString('zh-CN')} 次按键代币`, unchanged: '这就是你现在使用的名字', invalid_name: '请输入有效的用户名' }[result.reason] || '暂时无法修改名字';
      toast(message);
      return;
    }
    $('#profile-name-editor').hidden = true;
    toast(result.cost ? `名字已修改，消耗 ${result.cost.toLocaleString('zh-CN')} 次按键代币` : `以后大家会叫你“${result.name}”`);
    renderCharacter();
    queueSave();
  });
  $('#memory-list').addEventListener('click', (event) => { const button = event.target.closest('[data-memory-delete]'); if (!button) return; activeBond().privateMemories = activeBond().privateMemories.filter((item) => item.id !== button.dataset.memoryDelete); renderMemories(); queueSave(); });
  $('#activation-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('#activation-submit');
    const error = $('#activation-error');
    submit.disabled = true;
    error.textContent = '正在连接镜海服务…';
    try {
      const result = await api.activateService($('#activation-code').value);
      serviceStatus = result;
      serviceUsage = result.quota ? { license: result.license, quota: result.quota } : null;
      if (!state.userProfile.onboardingComplete) {
        state.userProfile.displayName = $('#activation-name').value.trim().slice(0, 20) || '你';
        state.userProfile.onboardingComplete = true;
      }
      $('#activation-dialog').hidden = true;
      setTimeout(() => updateClickThrough(), 0);
      render();
      queueSave();
      toast('激活成功，DeepSeek 对话服务已经接通');
    } catch (activationError) {
      error.textContent = activationError.message || '激活失败，请检查激活码和网络';
    } finally {
      submit.disabled = false;
    }
  });
  $('#activation-later').addEventListener('click', closeActivationDialog);
  $('#service-activate-button').addEventListener('click', openActivationDialog);
  $('#service-refresh-usage').addEventListener('click', () => refreshServiceUsage());
  $('#model-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = $('#model-provider').value;
    const label = { openai: 'OpenAI', deepseek: 'DeepSeek', custom: '自定义兼容服务' }[id] || id;
    try {
      modelConfig = await api.setModelConfig({ id, label, protocol: $('#model-protocol').value, endpoint: $('#model-endpoint').value, model: $('#model-name').value, apiKey: $('#model-key').value });
      $('#model-key').value = '';
      editingModelKeyFor = null;
      renderModelProfile(id);
      toast(`已切换到 ${label}`);
    } catch (error) { toast(error.message); }
  });
  $('#model-provider').addEventListener('change', (event) => { editingModelKeyFor = null; renderModelProfile(event.target.value); });
  $('#change-model-key').addEventListener('click', () => {
    editingModelKeyFor = $('#model-provider').value;
    renderModelProfile(editingModelKeyFor);
    $('#model-key').focus();
  });
  $('#pet-scale').addEventListener('input', (event) => {
    state.settings.petScale = Number(event.target.value) / 100;
    $('#pet-scale-value').textContent = `${event.target.value}%`;
    document.documentElement.style.setProperty('--pet-scale', String(state.settings.petScale));
    queueSave();
  });
  $('#show-desktop-timer').addEventListener('change', (event) => { state.settings.showDesktopTimer = event.target.checked; renderFocus(); queueSave(); });
  $('#timer-sound').addEventListener('change', (event) => { state.settings.timerSound = event.target.checked; queueSave(); });
  $('#timer-auto-cycle').addEventListener('change', (event) => { state.settings.timerAutoCycle = event.target.checked; queueSave(); });
  $('#timer-work-minutes').addEventListener('change', (event) => {
    state.settings.workMinutes = Math.max(1, Math.min(180, Number(event.target.value) || 25));
    if (!state.focus.active && state.focus.phase === 'work') state.focus.durationMinutes = state.settings.workMinutes;
    render(); queueSave();
  });
  $('#timer-rest-minutes').addEventListener('change', (event) => {
    state.settings.restMinutes = Math.max(1, Math.min(60, Number(event.target.value) || 5));
    if (!state.focus.active && state.focus.phase === 'rest') state.focus.durationMinutes = state.settings.restMinutes;
    render(); queueSave();
  });
  $('#smart-work-enabled').addEventListener('change', (event) => {
    const tracking = ensureWorkTracking(state);
    if (!event.target.checked && tracking.active) recordSmartWorkSession(stopWorkTracking(state, Date.now(), 'disabled'), '智能工作记录');
    tracking.enabled = event.target.checked;
    tracking.prompt = null;
    render(); queueSave();
  });
  $('#smart-work-detection-minutes').addEventListener('change', (event) => {
    ensureWorkTracking(state).detectionSeconds = Math.max(60, Math.min(1800, Number(event.target.value || 3) * 60));
    renderSettings(); queueSave();
  });
  $('#smart-work-apps').addEventListener('change', (event) => {
    const names = event.target.value.split(/[\n,，]+/).map((name) => name.trim()).filter(Boolean).slice(0, 40);
    if (!names.length) { toast('请至少保留一个工作软件名称'); renderSettings(); return; }
    ensureWorkTracking(state).workApps = [...new Set(names)];
    queueSave(); toast('工作软件列表已保存');
  });
  $('#lore-enabled').addEventListener('change', (event) => { state.lore.enabled = event.target.checked; queueSave(); });
  $('#lore-interval').addEventListener('change', (event) => {
    state.lore.intervalMinutes = Math.max(10, Math.min(180, Number(event.target.value) || 30));
    state.lore.nextRecallAt = Date.now() + state.lore.intervalMinutes * 60_000;
    renderSettings(); queueSave();
  });
  $('#lore-daily-limit').addEventListener('change', (event) => {
    state.lore.dailyLimit = Math.max(1, Math.min(30, Number(event.target.value) || 16));
    renderSettings(); queueSave();
  });
  $('#group-life-enabled').addEventListener('change', (event) => { state.settings.groupLife.enabled = event.target.checked; rescheduleGroupLife(); renderSettings(); queueSave(); });
  $('#group-life-frequency').addEventListener('change', (event) => { state.settings.groupLife.frequency = event.target.value; rescheduleGroupLife(); renderSettings(); queueSave(); });
  $('#group-life-daily-limit').addEventListener('change', (event) => {
    state.settings.groupLife.dailyLimitBase = Math.max(1, Math.min(20, Number(event.target.value) || 8));
    renderSettings(); queueSave();
  });
  $('#group-life-focus').addEventListener('change', (event) => { state.settings.groupLife.allowDuringFocus = event.target.checked; queueSave(); });
  $('#save-character-settings').addEventListener('click', () => {
    activeCharacter().persona.customPrompt = $('#persona-prompt').value.trim();
    state.worldContext = $('#world-context').value.trim();
    toast('角色 Prompt 与世界观已保存');
    queueSave();
  });
  $('#relationship-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const sourceId = $('#relationship-source').value;
    const targetId = $('#relationship-target').value;
    const type = $('#relationship-type').value;
    const note = $('#relationship-note').value.trim().slice(0, 80);
    if (!sourceId || !targetId || sourceId === targetId) { toast('请选择两个不同的角色'); return; }
    const duplicate = (state.relationships || []).some((edge) => [edge.sourceId, edge.targetId].includes(sourceId) && [edge.sourceId, edge.targetId].includes(targetId) && edge.type === type);
    if (duplicate) { toast('这条关系已经在网络中了'); return; }
    state.relationships.push({ id: crypto.randomUUID(), sourceId, targetId, type, note, mutable: true });
    $('#relationship-note').value = '';
    renderRelationshipNetwork(); queueSave(); toast('角色关系已加入网络');
  });
  $('#relationship-network').addEventListener('click', (event) => {
    const button = event.target.closest('[data-relationship-delete]');
    if (!button) return;
    state.relationships = state.relationships.filter((edge) => edge.mutable === false || edge.id !== button.dataset.relationshipDelete);
    renderRelationshipNetwork(); queueSave(); toast('自定义关系已删除');
  });
  $('#enable-usage-monitor').addEventListener('click', openUsageStartDialog);
  $('#work-detection-accept').addEventListener('click', () => {
    const result = acceptWorkSuggestion(state);
    if (result.ok) { setAction('work'); speak(result.mode === 'resume' ? '继续记录。刚才离开的时间不会算进去。' : '已经开始记录，刚才的工作时间也算在内。', 4400); }
    renderSmartWorkTracking(); queueSave();
  });
  $('#work-detection-dismiss').addEventListener('click', () => { dismissWorkSuggestion(state); renderSmartWorkTracking(); queueSave(); });
  $('#focus-recovery-resume').addEventListener('click', () => {
    if (!resumeFocus(state)) return;
    setAction(state.focus.phase === 'work' ? 'work' : 'sit');
    playTimerSound('start');
    speak('继续。离开的时间没有算进去。', 4200);
    render(); queueSave();
  });
  $('#focus-recovery-end').addEventListener('click', () => completeFocus(false));
  $('#smart-work-toggle').addEventListener('click', () => {
    const tracking = ensureWorkTracking(state);
    if (tracking.active) {
      const saved = recordSmartWorkSession(stopWorkTracking(state, Date.now(), 'manual'), '智能工作记录');
      toast(saved ? '本段工作已经保存' : '不足一分钟，本次没有计入');
      setAction('sit');
    } else {
      if (!usageMonitorRunning) { toast('请先启用下方设备统计，智能记录才知道你是否仍在电脑前'); openUsageStartDialog(); return; }
      if ((state.focus.active || state.focus.paused) && state.focus.phase === 'work') { toast('请先处理当前专注计时，不需要重复开启'); return; }
      startManualWorkTracking(state); setAction('work'); speak('工作记录开始。离开电脑后我会替你自动暂停。', 4400);
    }
    render(); queueSave();
  });
  $$('[data-retro-work]').forEach((button) => button.addEventListener('click', () => {
    if (ensureWorkTracking(state).active || ((state.focus.active || state.focus.paused) && state.focus.phase === 'work')) { toast('正在计时或等待恢复时不能补记，避免重复累计'); return; }
    const minutes = Math.max(1, Math.min(180, Number(button.dataset.retroWork || 0)));
    recordSmartWorkSession({ seconds: minutes * 60, startedAt: Date.now() - minutes * 60_000, endedAt: Date.now(), source: 'retroactive' }, `补记工作 ${minutes} 分钟`);
    render(); queueSave(); toast(`已补记最近 ${minutes} 分钟工作`);
  }));
  $('#backup-now').addEventListener('click', async () => {
    try { await api.createBackup(state); await renderBackupStatus(); toast('本地数据快照已创建'); }
    catch (error) { toast(`备份失败：${error.message}`); }
  });
  $('#backup-export').addEventListener('click', async () => {
    try { const result = await api.exportBackup(state); if (!result.canceled) toast('备份文件已导出'); }
    catch (error) { toast(`导出失败：${error.message}`); }
  });
  $('#backup-import').addEventListener('click', async () => {
    try {
      const result = await api.importBackup();
      if (result.canceled) return;
      if (!window.confirm('恢复这个备份后，当前数据会先保存为快照，然后被备份内容替换。继续吗？')) return;
      await applyRestoredState(result.state, '所选备份');
    } catch (error) { toast(`恢复失败：${error.message}`); }
  });
  $('#backup-restore-latest').addEventListener('click', async () => {
    try {
      if (!window.confirm('恢复最近一份本地备份吗？当前数据会先保存为快照。')) return;
      const result = await api.restoreLatestBackup();
      await applyRestoredState(result.state, '最近备份');
    } catch (error) { toast(`恢复失败：${error.message}`); }
  });
  $('#export-character').addEventListener('click', exportCharacter);
  $('#import-character').addEventListener('change', (event) => event.target.files[0] && importCharacter(event.target.files[0]));
  api.onCharacterCreated((character) => {
    try {
      installCharacter(character);
      toast(`${character.name} 已加入角色库`);
    } catch (error) { toast(`角色保存失败：${error.message}`); }
  });
  api.onPowerState((power) => {
    state.reminders.paused = power === 'suspend';
    if (power === 'suspend' && state.focus.active) pauseActiveFocus('system_suspend');
    if (power === 'suspend' && ensureWorkTracking(state).active) {
      const record = stopWorkTracking(state, Date.now(), 'system_suspend');
      ensureWorkTracking(state).paused = true;
      recordSmartWorkSession(record, '休眠前的智能工作记录');
      renderSmartWorkTracking();
    }
    if (power === 'resume') { const now = Date.now(); state.reminders.lastHydrationAt = now; state.reminders.lastMovementAt = now; state.reminders.lastBreakAt = now; }
    queueSave();
  });
  api.onActivitySample(applyActivitySample);
  api.onTodosChanged?.((todos) => {
    if (!Array.isArray(todos)) return;
    state.todos = todos;
    renderTodos();
  });
}

async function init() {
  const loadedState = await api.loadState();
  state = migrateState(loadedState || createInitialState());
  ensureProfileSystems(state);
  ensureGroupChat(state);
  ensureWorkTracking(state);
  ensureFocusGuard(state);
  if (state.focus.active) {
    const safeStopAt = Math.max(Number(state.focus.startedAt || 0), Number(loadedState?.lastSavedAt || state.focus.startedAt || 0));
    const interrupted = pauseFocus(state, safeStopAt, 'app_restart');
    recordFocusSegment(interrupted, '程序关闭前的工作');
  }
  const historicalAchievements = evaluateAchievements(state);
  const today = localDateKey();
  state.usageStats ||= {};
  state.usageStats[today] = { activeSeconds: 0, keyCount: 0, apps: {}, ...(state.usageStats[today] || {}), petOpened: true };
  agendaDate = today;
  const todayDate = dateFromKey(today);
  usageCalendarMonth = new Date(todayDate.getFullYear(), todayDate.getMonth(), 1);
  state.lore.lastUserActivityAt = Date.now();
  const pinnedCharacter = state.characters.find((character) => character.id === state.settings.pinnedCharacterId);
  const roster = activeRosterIds();
  if (pinnedCharacter && roster.includes(pinnedCharacter.id)) state.activeCharacterId = pinnedCharacter.id;
  else state.activeCharacterId = roster[0] || state.characters[0].id;
  state.activityRewards ||= { date: localDateKey(), count: 0, dailyLimit: 8 };
  bindEvents();
  modelConfig = await api.getModelStatus();
  serviceStatus = await api.getServiceStatus().catch(() => ({ required: false, active: false, proxyConfigured: false, allowDirectProviderSettings: true }));
  if (serviceStatus.active) await refreshServiceUsage({ quiet: true });
  [loreDatabase, archiveDatabase] = await Promise.all([
    api.loadLore().catch(() => null),
    api.loadCharacterArchive().catch(() => ({ schema_version: 1, characters: [] }))
  ]);
  archiveDatabaseErrors = validateCharacterArchive(archiveDatabase);
  if (!archiveDatabaseErrors.length) syncArchiveUnlocks(state, archiveDatabase);
  const monitorStatus = await api.getActivityMonitorStatus();
  usageMonitorRunning = Boolean(monitorStatus.running);
  if (monitorStatus.running) { $('#enable-usage-monitor').textContent = '统计运行中'; $('#enable-usage-monitor').disabled = true; }
  renderModelProfile();
  await renderBackupStatus();
  render();
  if (serviceStatus.required && (!serviceStatus.active || !state.userProfile.onboardingComplete)) openActivationDialog();
  achievementAnnouncementsEnabled = true;
  if (historicalAchievements.length) queueSave();
  refreshCharacterHitMap();
  await api.setCardOpen(false);
  api.setClickThrough?.(true);
  clickThroughIgnored = true;
  dispatch('app_started');
  setTimeout(() => speak(fixedLine('app_started', activeBond().trust, Math.random(), activeCharacter().id)), 450);
  if (historicalAchievements.length) setTimeout(() => toast(`根据历史记录补发了 ${historicalAchievements.length} 项成就`), 1100);
  if (!monitorStatus.running) setTimeout(openUsageStartDialog, 850);
  setInterval(checkRoleLife, 1000);
  setInterval(checkReminders, 30000);
  scheduleGroupLife(state);
  setInterval(checkGroupLife, 30000);
  setInterval(renderFocus, 1000);
  setInterval(queueSave, 30000);
  scheduleAmbientSpeech();
  queueSave();
}

init().catch((error) => { document.body.innerHTML = `<div style="padding:20px;background:#252833;color:white">启动失败：${escapeHtml(error.message)}</div>`; });
