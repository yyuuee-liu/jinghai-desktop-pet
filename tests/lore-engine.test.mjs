import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/core.mjs';
import { recordLoreRecall, selectLoreRecall } from '../src/lore-engine.mjs';

const defaults = {
  max_bubbles_per_recall: 2,
  max_lore_recalls_per_day: 3,
  same_event_cooldown_hours: 24,
  same_line_cooldown_hours: 72,
  minimum_idle_minutes_before_optional_recall: 20,
  base_recall_probability_per_eligible_check: .06,
  do_not_interrupt_focus_mode: true
};

function database(event = {}) {
  return {
    runtime_defaults: defaults,
    events: [{
      event_id: 'ms_daily',
      worldline: 'mirror_sea',
      title: '镜海日常',
      participants: ['lan_qingqiu'],
      unlock: { requires_current_era: 'mirror_sea' },
      recall_policy: 'safe default',
      idle_dialogue: [{ mood: 'warm', privacy: 'public_safe', bubbles: [{ speaker: 'lan_qingqiu', text: '今天观澜台很安静。' }] }],
      ...event
    }]
  };
}

test('lore recall obeys 30-minute schedule, focus mode and cooldown', () => {
  const now = new Date(2026, 7, 17, 12).getTime();
  const state = createInitialState(now - 30 * 60_000);
  state.lore.lastUserActivityAt = now;
  const recall = selectLoreRecall(database(), state, 'lan_qingqiu', now, () => 0);
  assert.equal(recall.lines[0], '今天观澜台很安静。');
  recordLoreRecall(state, recall, now);
  assert.equal(selectLoreRecall(database(), state, 'lan_qingqiu', now + 1000, () => 0), null);
  state.focus.active = true;
  assert.equal(selectLoreRecall(database({ event_id: 'other' }), state, 'lan_qingqiu', now + 1000, () => 0), null);
});

test('private archive events expose only public-safe fragments above trust 90', () => {
  const now = new Date(2026, 7, 17, 12).getTime();
  const state = createInitialState(now - 30 * 60_000);
  state.lore.lastUserActivityAt = now - 30 * 60_000;
  const privateEvent = database({ event_id: 'ms_private', unlock: { requires_current_era: 'mirror_sea', private_mode: true } });
  state.bonds.lan_qingqiu.trust = 90;
  assert.equal(selectLoreRecall(privateEvent, state, 'lan_qingqiu', now, () => 0), null);
  state.bonds.lan_qingqiu.trust = 91;
  assert.ok(selectLoreRecall(privateEvent, state, 'lan_qingqiu', now, () => 0));
});

test('locked worldlines and trauma events never enter default idle recall', () => {
  const now = new Date(2026, 7, 17, 12).getTime();
  const state = createInitialState(now - 30 * 60_000);
  state.lore.lastUserActivityAt = now - 30 * 60_000;
  assert.equal(selectLoreRecall(database({ worldline: 'yunchuan' }), state, 'lan_qingqiu', now, () => 0), null);
  assert.equal(selectLoreRecall(database({ unlock: { trauma_consent: true } }), state, 'lan_qingqiu', now, () => 0), null);
});
