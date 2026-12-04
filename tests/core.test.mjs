import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_CHARACTER_LIMIT,
  SCHEMA_VERSION,
  addTrust,
  buildSystemPrompt,
  canonicalIdentityReply,
  createInitialState,
  deviceBondRequirement,
  dueTodoReminder,
  dueReminder,
  isWithinTimeRange,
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
} from '../src/core.mjs';

test('private bonds remain isolated between characters', () => {
  const state = createInitialState(1_000_000);
  addTrust(state, 'lan_qingqiu', 12, '完成任务', 1_100_000);
  assert.equal(state.bonds.lan_qingqiu.trust, 12);
  assert.equal(state.bonds.lin_cang.trust, 0);
  assert.equal(state.bonds.lin_cang.privateMemories.length, 0);
});

test('trust rewards unlock once', () => {
  const state = createInitialState();
  assert.deepEqual(addTrust(state, 'lan_qingqiu', 10, '完成任务'), ['解锁「安心」对白']);
  assert.deepEqual(addTrust(state, 'lan_qingqiu', 2, '喝水'), []);
});

test('overnight time ranges work', () => {
  assert.equal(isWithinTimeRange('23:30', '23:00', '08:00'), true);
  assert.equal(isWithinTimeRange('07:30', '23:00', '08:00'), true);
  assert.equal(isWithinTimeRange('12:00', '23:00', '08:00'), false);
});

test('reminders obey global quiet and daily limits', () => {
  const noon = new Date(2026, 7, 16, 12, 0).getTime();
  const state = createInitialState(noon - 4 * 60 * 60 * 1000);
  state.reminders.global.quietStart = '23:00';
  state.reminders.global.quietEnd = '08:00';
  assert.equal(dueReminder(state, noon), 'movement');
  state.reminders.sentToday = state.reminders.global.dailyReminderLimit;
  assert.equal(dueReminder(state, noon), null);
});

test('schedule resolves character by mode and time', () => {
  const state = createInitialState();
  const ten = new Date(2026, 7, 16, 10, 0).getTime();
  state.mode = 'work';
  assert.equal(scheduledCharacter(state, ten), 'lan_qingqiu');
});

test('character package validation rejects unsafe shapes', () => {
  const state = createInitialState();
  assert.deepEqual(validateCharacterPackage(state.characters[0]), []);
  const invalid = structuredClone(state.characters[0]);
  invalid.id = '../bad';
  invalid.coachingPolicy.hydrationMinutes = 1;
  assert.ok(validateCharacterPackage(invalid).length >= 2);
});

test('old state receives current defaults during migration', () => {
  const migrated = migrateState({ schemaVersion: 0, userProfile: { displayName: 'M' } });
  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.equal(migrated.settings.groupLife.frequency, 'normal');
  assert.equal(migrated.settings.groupLife.dailyLimitBase, 8);
  assert.equal(migrated.focus.linkedTodoId, null);
  assert.equal(migrated.userProfile.displayName, 'M');
  assert.ok(migrated.characters.length >= 2);
});

test('first custom user name is free and later renames spend key tokens', () => {
  const state = createInitialState();
  assert.equal(userRenamePrice(state), 0);
  const first = renameUserProfile(state, ' 小镜 ', 1000);
  assert.deepEqual({ ok: first.ok, name: first.name, cost: first.cost }, { ok: true, name: '小镜', cost: 0 });
  assert.equal(userRenamePrice(state), 3000);
  assert.equal(renameUserProfile(state, '第二个名字', 2000).reason, 'insufficient');
  state.deviceBondPool.keyCount = 5000;
  const second = renameUserProfile(state, '第二个名字', 3000);
  assert.equal(second.ok, true);
  assert.equal(second.cost, 3000);
  assert.equal(state.deviceBondPool.keyCount, 2000);
  assert.equal(state.tokenLedger[0].type, 'profile_rename');
});

test('existing named profiles migrate as already initialized', () => {
  const state = migrateState({ schemaVersion: 17, userProfile: { displayName: '旧名字' }, deviceBondPool: { keyCount: 3000 } });
  assert.equal(state.userProfile.renameCount, 1);
  assert.equal(userRenamePrice(state), 3000);
});

test('bond growth is limited per character by cooldown and daily cap', () => {
  const start = new Date(2026, 7, 17, 9).getTime();
  const state = createInitialState(start);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '聊天', start, 'chat').rewarded, true);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '连续聊天', start + 60_000, 'chat').rewarded, false);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '稍后聊天', start + 2 * 3_600_000, 'chat').rewarded, true);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '再聊一次', start + 4 * 3_600_000, 'chat').rewarded, true);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '当天更多聊天', start + 7 * 3_600_000, 'chat').rewarded, false);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '点击', start, 'click').rewarded, true);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '连续点击', start + 60_000, 'click').rewarded, false);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '稍后点击', start + 4 * 3_600_000, 'click').rewarded, true);
  assert.equal(rewardBondInteraction(state, 'lin_cang', '更多点击', start + 8 * 3_600_000, 'click').rewarded, false);
  assert.equal(state.bonds.lin_cang.trust, 5);
  assert.equal(state.bonds.lan_qingqiu.trust, 0);
});

test('work timer redemption uses clear trust tiers and preserves key tokens', () => {
  const state = createInitialState();
  const early = deviceBondRequirement(0);
  const late = deviceBondRequirement(80);
  assert.equal(early.workSeconds, 45 * 60);
  assert.equal(late.workSeconds, 240 * 60);
  assert.equal(early.keyCount, null);
  state.deviceBondPool = { workSeconds: early.workSeconds, keyCount: 9999 };
  const result = redeemDeviceBond(state, 'lan_qingqiu');
  assert.equal(result.rewarded, true);
  assert.equal(result.currency, 'workSeconds');
  assert.equal(state.deviceBondPool.workSeconds, 0);
  assert.equal(state.deviceBondPool.keyCount, 9999);
});

test('device redemption is globally limited to one per day while dated usage remains immutable', () => {
  const state = createInitialState();
  const requirement = deviceBondRequirement(0);
  state.deviceBondPool = { workSeconds: requirement.workSeconds * 2, keyCount: 8000 };
  state.usageStats['2026-08-18'] = { activeSeconds: 7200, keyCount: 4321, apps: { Obsidian: 3600 }, petOpened: true };
  const historicalRecord = structuredClone(state.usageStats['2026-08-18']);
  const result = redeemDeviceBond(state, 'lin_cang');
  assert.equal(result.rewarded, true);
  assert.equal(result.currency, 'workSeconds');
  assert.equal(state.deviceBondPool.workSeconds, requirement.workSeconds);
  assert.equal(state.deviceBondPool.keyCount, 8000);
  assert.equal(redeemDeviceBond(state, 'lan_qingqiu').reason, 'daily_limit');
  assert.deepEqual(state.usageStats['2026-08-18'], historicalRecord);
});

test('old screen-time token balance is not migrated into work-timer currency', () => {
  const migrated = migrateState({ schemaVersion: 11, deviceBondPool: { activeSeconds: 99999, keyCount: 321 } });
  assert.deepEqual(migrated.deviceBondPool, { workSeconds: 0, keyCount: 321 });
});

test('every crossed ten-point bond stage queues one character-specific milestone event', () => {
  const state = createInitialState();
  addTrust(state, 'lin_cang', 31, '测试关系里程碑', 123456);
  assert.deepEqual(state.bonds.lin_cang.unlockedMilestones, [10, 20, 30]);
  assert.deepEqual(state.bondEvents.map((event) => event.level), [10, 20, 30]);
  assert.ok(state.bondEvents.every((event) => event.characterId === 'lin_cang' && event.dialogue && event.featureKey === null));
});

test('migration keeps todos, every chat entry and existing trust while adding new bond defaults', () => {
  const old = createInitialState();
  old.schemaVersion = 6;
  old.todos = [{ id: 'todo-1', title: '保留我', completed: false }];
  old.bonds.xu_tuan.trust = 42;
  old.conversation.xu_tuan = Array.from({ length: 45 }, (_, index) => ({ id: `m-${index}`, role: index % 2 ? 'assistant' : 'user', text: `消息${index}`, createdAt: 1000 + index }));
  const migrated = migrateState(old);
  assert.equal(migrated.todos[0].title, '保留我');
  assert.equal(migrated.bonds.xu_tuan.trust, 42);
  assert.equal(migrated.conversation.xu_tuan.length, 45);
  assert.equal(migrated.bondProgress.xu_tuan.dailyLimit, 10);
});

test('built-in personas and offline replies stay distinct across characters and trust stages', () => {
  const state = createInitialState();
  assert.ok(state.characters.every((character) => !character.persona.traits.includes('待补充')));
  const replies = state.characters.map((character) => offlineReply(character, '我有点累', 'chat', 0));
  assert.equal(new Set(replies).size, 7);
  assert.notEqual(offlineReply(state.characters[0], '我有点累', 'chat', 0), offlineReply(state.characters[0], '我有点累', 'chat', 70));
});

test('built-in genders, pronouns and lover relationships are immutable canonical facts', () => {
  const state = createInitialState();
  const byId = Object.fromEntries(state.characters.map((character) => [character.id, character]));
  assert.deepEqual([byId.lan_qingqiu.gender, byId.lin_cang.gender, byId.xu_tuan.gender, byId.karlie_bernadotte.gender], ['male', 'female', 'male', 'female']);
  assert.deepEqual([byId.lan_qingqiu.pronoun, byId.lin_cang.pronoun, byId.xu_tuan.pronoun, byId.karlie_bernadotte.pronoun], ['他', '她', '他', '她']);
  assert.ok(byId.lan_qingqiu.relationships.some((edge) => edge.targetId === 'lin_cang' && edge.type === 'lovers' && edge.mutable === false));
  assert.ok(byId.xu_tuan.relationships.some((edge) => edge.targetId === 'karlie_bernadotte' && edge.type === 'lovers' && edge.mutable === false));
  assert.match(buildSystemPrompt(state, 'lan_qingqiu'), /林苍是女性，代词用“她”，与兰擎秋是固定爱侣/);
  assert.match(buildSystemPrompt(state, 'lin_cang'), /兰擎秋是男性.+身高188厘米.+剑眉星目/);
  assert.equal(byId.lan_qingqiu.heightCm, 188);
  assert.equal(byId.lin_cang.heightCm, 168);
  assert.equal(byId.xu_tuan.heightCm, 192);
  assert.match(byId.karlie_bernadotte.appearance, /白发、粉色眼睛，长相明艳/);
  assert.equal(byId.ji_fengzhi.relationships.some((edge) => edge.type === 'lovers'), false);
  assert.deepEqual(byId.ji_fengzhi.romanceRoute, { eligible: true, requiresExplicitUserChoice: true, fixedPartnerId: null });
  state.bonds.ji_fengzhi.trust = 60;
  assert.match(buildSystemPrompt(state, 'ji_fengzhi'), /恋爱高手.+主动说带试探性的暧昧话/);
  assert.match(buildSystemPrompt(state, 'ji_fengzhi'), /不得自称用户恋人/);
  assert.equal(canonicalIdentityReply('lan_qingqiu', '林苍是谁呀？'), '林苍是女性，也是我的爱侣。');
  assert.equal(canonicalIdentityReply('xu_tuan', '卡尔利是男生还是女生？'), '卡尔利·贝尔纳多特是女性，也是我的爱侣。');
  assert.equal(canonicalIdentityReply('thirty_seven', '石榴是谁？'), '石榴是女性，也是我的爱侣。');
  assert.equal(canonicalIdentityReply('ji_fengzhi', '季冯之是男生还是女生？'), '我是男性。');
  assert.match(canonicalIdentityReply('lin_cang', '兰擎秋长什么样？'), /身高188厘米.+白发蓝眼.+剑眉星目/);
});

test('migration corrects stale built-in gender and relationship mistakes without losing custom prompts', () => {
  const old = createInitialState();
  old.schemaVersion = 9;
  const lin = old.characters.find((character) => character.id === 'lin_cang');
  lin.gender = 'male';
  lin.pronoun = '他';
  lin.heightCm = 180;
  lin.appearance = '短发红眼';
  lin.relationships = [];
  lin.persona.customPrompt = '保留这条用户补充设定';
  const migrated = migrateState(old);
  const corrected = migrated.characters.find((character) => character.id === 'lin_cang');
  assert.equal(corrected.gender, 'female');
  assert.equal(corrected.pronoun, '她');
  assert.equal(corrected.heightCm, 168);
  assert.match(corrected.appearance, /黑色长卷发、绿色眼睛/);
  assert.ok(corrected.relationships.some((edge) => edge.targetId === 'lan_qingqiu' && edge.type === 'lovers'));
  assert.equal(corrected.persona.customPrompt, '保留这条用户补充设定');
});

test('migration adds all built-in character art without losing existing bonds', () => {
  const old = createInitialState();
  old.schemaVersion = 2;
  old.characters = old.characters.slice(0, 2).map(({ art, ...character }) => character);
  old.bonds.lan_qingqiu.trust = 17;
  const migrated = migrateState(old);
  assert.equal(migrated.characters.length, 7);
  assert.equal(migrated.bonds.lan_qingqiu.trust, 17);
  assert.ok(migrated.characters.every((character) => character.art?.endsWith('.png')));
  assert.ok(migrated.bonds.karlie_bernadotte);
  assert.ok(migrated.bonds.xu_tuan);
  assert.ok(migrated.bonds.ji_fengzhi);
  assert.ok(migrated.bonds.shiliu);
  assert.ok(migrated.bonds.thirty_seven);
});

test('migration pins the previously selected character instead of reverting to default', () => {
  const old = createInitialState();
  old.settings = { petScale: 1 };
  old.activeCharacterId = 'xu_tuan';
  const migrated = migrateState(old);
  assert.equal(migrated.settings.pinnedCharacterId, 'xu_tuan');
  assert.equal(migrated.settings.characterRotationEnabled, false);
});

test('active character roster is capped, persistent and keeps the preferred character', () => {
  const state = createInitialState();
  assert.equal(state.settings.enabledCharacterIds.length, ACTIVE_CHARACTER_LIMIT);
  const selected = normalizeCharacterRoster(state.characters, ['lin_cang', 'xu_tuan'], 'lin_cang');
  assert.deepEqual(selected, ['lin_cang', 'xu_tuan']);
  const old = createInitialState();
  delete old.settings.enabledCharacterIds;
  old.activeCharacterId = 'thirty_seven';
  old.settings.pinnedCharacterId = 'thirty_seven';
  const migrated = migrateState(old);
  assert.equal(migrated.settings.enabledCharacterIds.length, ACTIVE_CHARACTER_LIMIT);
  assert.equal(migrated.settings.enabledCharacterIds[0], 'thirty_seven');
});

test('public activity records do not change any character bond', () => {
  const state = createInitialState();
  recordActivity(state, 'task', '完成公共待办', 1_000);
  assert.equal(state.activityLog.length, 1);
  assert.ok(Object.values(state.bonds).every((bond) => bond.trust === 0));
});

test('todo reminders prioritize overdue and throttle repeated reminders', () => {
  const now = new Date(2026, 7, 16, 12, 0).getTime();
  const state = createInitialState(now);
  state.todos.push({ id: 'a', title: '交稿', completed: false, dueAt: new Date(now - 1000).toISOString(), lastRemindedAt: 0 });
  assert.equal(dueTodoReminder(state, now)?.kind, 'overdue');
  state.todos[0].lastRemindedAt = now;
  assert.equal(dueTodoReminder(state, now), null);
});
