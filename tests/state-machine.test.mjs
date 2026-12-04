import test from 'node:test';
import assert from 'node:assert/strict';
import { RoleStateMachine, activityForEvent, autonomousActivity, fixedLine, trustStage } from '../src/state-machine.mjs';

test('trust has exactly three relationship stages', () => {
  assert.deepEqual([trustStage(0), trustStage(24), trustStage(25), trustStage(59), trustStage(60)], [1, 1, 2, 2, 3]);
});

test('state events map to bounded base actions', () => {
  assert.equal(activityForEvent('focus_started', { current: 'idle' }).action, 'work');
  assert.equal(activityForEvent('hydration_due', { current: 'idle' }).action, 'drink');
  assert.equal(activityForEvent('late_night', { current: 'read' }).action, 'sleepy');
});

test('non-interruptible actions reject low-priority interruption', () => {
  assert.equal(activityForEvent('user_click', { current: 'drink', annoyance: 0 }), null);
});

test('autonomous activities respect work and late-night context', () => {
  assert.equal(autonomousActivity({ hour: 1, mode: 'work', trust: 0, seed: 0 }).action, 'sleepy');
  assert.equal(autonomousActivity({ hour: 10, mode: 'work', trust: 0, seed: 0 }).action, 'read');
});

test('fixed lines change across trust stages', () => {
  assert.notEqual(fixedLine('task_completed', 0, 0), fixedLine('task_completed', 70, 0));
  assert.notEqual(fixedLine('task_completed', 0, 0, 'lin_cang'), fixedLine('task_completed', 0, 0, 'xu_tuan'));
});

test('role state machine expires and transitions deterministically', () => {
  const machine = new RoleStateMachine('idle', 0);
  assert.equal(machine.dispatch('focus_started', {}, 100), true);
  assert.equal(machine.action, 'work');
  assert.equal(machine.expired(100), false);
  assert.equal(machine.expired(31_000), true);
});
