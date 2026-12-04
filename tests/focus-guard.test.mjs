import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPausedFocus, pauseFocus, resumeFocus } from '../src/focus-guard.mjs';

test('countdown focus pauses without counting time away and resumes with its remaining time', () => {
  const state = { focus: { active: true, paused: false, phase: 'work', timerMode: 'countdown', startedAt: 1_000, endsAt: 61_000, accumulatedElapsedMs: 0, linkedTodoId: 'todo-1' } };
  const result = pauseFocus(state, 21_000, 'idle');
  assert.equal(result.segmentDurationMs, 20_000);
  assert.equal(state.focus.pausedRemainingMs, 40_000);
  assert.equal(state.focus.active, false);
  assert.equal(resumeFocus(state, 101_000), true);
  assert.equal(state.focus.endsAt, 141_000);
  assert.equal(state.focus.accumulatedElapsedMs, 20_000);
});

test('countup focus keeps accumulated active time across pauses', () => {
  const state = { focus: { active: true, phase: 'work', timerMode: 'countup', startedAt: 1_000, endsAt: null, accumulatedElapsedMs: 30_000 } };
  pauseFocus(state, 11_000, 'system_suspend');
  assert.equal(state.focus.accumulatedElapsedMs, 40_000);
  resumeFocus(state, 80_000);
  assert.equal(state.focus.startedAt, 80_000);
  assert.equal(state.focus.endsAt, null);
});

test('ending a paused focus clears recovery state and linked task', () => {
  const state = { focus: { active: false, paused: true, pausedAt: 20, pauseReason: 'idle', pausedRemainingMs: 5000, accumulatedElapsedMs: 10000, linkedTodoId: 'todo-1' } };
  clearPausedFocus(state);
  assert.equal(state.focus.paused, false);
  assert.equal(state.focus.accumulatedElapsedMs, 0);
  assert.equal(state.focus.linkedTodoId, null);
});
