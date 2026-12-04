import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/core.mjs';
import { GROUP_LIFE_SCENES, addGroupMessage, buildGroupCharacterPrompt, effectiveGroupLifeLimit, emitDueGroupLife, ensureGroupRoom, openGroupRoom, planGroupResponses, selectGroupResponders } from '../src/group-chat.mjs';
import { GROUP_PRESETS } from '../src/group-chat.mjs';

test('group rooms keep bounded shared history without changing character bonds', () => {
  const state = createInitialState(1000);
  const before = structuredClone(state.bonds);
  const room = openGroupRoom(state, 'lan_lin', 1000);
  addGroupMessage(state, 'lan_lin', 'user', '你们今天都在做什么？', { createdAt: 2000 });
  addGroupMessage(state, 'lan_lin', 'assistant', '刚看完一份报告。', { characterId: 'lan_qingqiu', createdAt: 3000 });
  assert.deepEqual(room.participantIds, ['lan_qingqiu', 'lin_cang']);
  assert.equal(room.messages.length, 2);
  assert.deepEqual(state.bonds, before);
});

test('small-room responder order rotates and never exceeds two characters', () => {
  const state = createInitialState();
  const room = openGroupRoom(state, 'shiliu_thirty_seven');
  addGroupMessage(state, 'shiliu_thirty_seven', 'user', '大家好');
  assert.deepEqual(selectGroupResponders(room), ['shiliu', 'thirty_seven']);
  addGroupMessage(state, 'shiliu_thirty_seven', 'user', '继续呢');
  assert.deepEqual(selectGroupResponders(room), ['thirty_seven', 'shiliu']);
});

test('five permanent rooms include siblings and one bounded all-character lounge', () => {
  assert.equal(GROUP_PRESETS.length, 5);
  assert.deepEqual(GROUP_PRESETS.find((preset) => preset.id === 'lin_ji').participantIds, ['lin_cang', 'ji_fengzhi']);
  assert.equal(GROUP_PRESETS.find((preset) => preset.id === 'mirror_lounge').participantIds.length, 7);
  const state = createInitialState();
  const room = openGroupRoom(state, 'mirror_lounge');
  addGroupMessage(state, 'mirror_lounge', 'user', '兰总、37和季冯之怎么看？');
  assert.deepEqual(selectGroupResponders(room, '兰总、37和季冯之怎么看？'), ['lan_qingqiu', 'ji_fengzhi', 'thirty_seven']);
});

test('public lounge may stay quiet or let several characters answer', () => {
  const state = createInitialState();
  const room = openGroupRoom(state, 'mirror_lounge');
  addGroupMessage(state, 'mirror_lounge', 'user', '有人吗');
  assert.deepEqual(selectGroupResponders(room, '有人吗', () => 0.1), []);
  assert.equal(selectGroupResponders(room, '有人吗', () => 0.99).length, 3);
  const plan = planGroupResponses(room, '兰总在吗', () => 0.5);
  assert.equal(plan[0].characterId, 'lan_qingqiu');
  assert.ok(plan[0].delayMs >= 900);
});

test('daily group life adds bounded background scenes without switching rooms or bonds', () => {
  const state = createInitialState(1000);
  const before = structuredClone(state.bonds);
  const lounge = ensureGroupRoom(state, 'mirror_lounge', 1000);
  lounge.life = { date: '1970-01-01', count: 0, nextAt: 2000, recentSceneIds: [] };
  const emitted = emitDueGroupLife(state, 3000, () => 0);
  assert.equal(emitted.sceneId, 'report_page_seven');
  assert.equal(lounge.messages.length, 3);
  assert.equal(state.groupChat.activePresetId, null);
  assert.deepEqual(state.bonds, before);
  assert.equal(emitDueGroupLife(state, 3001, () => 0), null);
});

test('group life catalog is broad and daily limit grows with average trust', () => {
  assert.ok(GROUP_LIFE_SCENES.length >= 30);
  const state = createInitialState();
  assert.deepEqual(effectiveGroupLifeLimit(state), { baseLimit: 8, trustBonus: 0, averageTrust: 0, total: 8 });
  for (const bond of Object.values(state.bonds)) bond.trust = 60;
  assert.equal(effectiveGroupLifeLimit(state).total, 14);
  state.settings.groupLife.dailyLimitBase = 20;
  for (const bond of Object.values(state.bonds)) bond.trust = 100;
  assert.equal(effectiveGroupLifeLimit(state).total, 30);
});

test('each group character prompt keeps a single speaker and fixed relationships', () => {
  const state = createInitialState();
  state.userProfile.displayName = '小镜';
  const room = openGroupRoom(state, 'lan_lin');
  addGroupMessage(state, 'lan_lin', 'user', '晚上好');
  const prompt = buildGroupCharacterPrompt(state, room, 'lin_cang');
  assert.match(prompt, /你只能写当前角色自己的一条发言/);
  assert.match(prompt, /固定关系不可改变/);
  assert.match(prompt, /小镜/);
  assert.match(prompt, /林苍是女性/);
});
