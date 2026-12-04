import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/core.mjs';
import { ACHIEVEMENTS, ensureProfileSystems, evaluateAchievements, purchaseCollectible } from '../src/achievements.mjs';
import { addGroupMessage, openGroupRoom } from '../src/group-chat.mjs';

test('achievement catalog is broad, stable and grants each achievement once', () => {
  const state = createInitialState(1000);
  ensureProfileSystems(state);
  state.profileMetrics.clickCount = 1;
  state.todos.push({ id: 't', title: 'test', completed: false, createdAt: 1000 });
  const first = evaluateAchievements(state, 2000);
  assert.ok(ACHIEVEMENTS.length >= 40);
  assert.ok(first.some((item) => item.id === 'first_click'));
  assert.ok(first.some((item) => item.id === 'first_todo'));
  assert.deepEqual(evaluateAchievements(state, 3000), []);
});

test('group chat unlocks its own achievement and earned titles remain equipable', () => {
  const state = createInitialState();
  openGroupRoom(state, 'lan_lin');
  addGroupMessage(state, 'lan_lin', 'user', '晚上好');
  const unlocked = evaluateAchievements(state, 6000);
  assert.ok(unlocked.some((item) => item.id === 'first_group_chat'));
  state.groupChat.totalUserTurns = 20;
  evaluateAchievements(state, 7000);
  assert.ok(state.collection.titles.includes('镜海群聊主持人'));
});

test('key tokens purchase complete themes without changing usage history', () => {
  const state = createInitialState();
  state.deviceBondPool.keyCount = 5000;
  state.usageStats['2026-08-26'] = { activeSeconds: 60, keyCount: 5000, apps: {}, petOpened: true };
  const history = structuredClone(state.usageStats);
  const result = purchaseCollectible(state, 'theme_mist_lab', 5000);
  assert.equal(result.ok, true);
  assert.equal(state.deviceBondPool.keyCount, 500);
  assert.ok(state.collection.unlocked.includes('theme_mist_lab'));
  assert.deepEqual(state.usageStats, history);
});

test('legacy bubble or border ownership migrates to the mist laboratory theme', async () => {
  const { migrateState } = await import('../src/core.mjs');
  const state = migrateState({ schemaVersion: 16, collection: { unlocked: ['bubble_ice'], equippedBubble: 'bubble_ice' } });
  assert.ok(state.collection.unlocked.includes('theme_mirror_dark'));
  assert.ok(state.collection.unlocked.includes('theme_mist_lab'));
  assert.equal(state.collection.equippedTheme, 'theme_mist_lab');
});
