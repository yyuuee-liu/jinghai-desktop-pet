import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/core.mjs';
import { acceptWorkSuggestion, dismissWorkSuggestion, ensureWorkTracking, processWorkActivitySample, startManualWorkTracking } from '../src/work-tracking.mjs';

test('work detection suggests recording after sustained activity in a configured app', () => {
  const state = createInitialState(1000);
  const tracking = ensureWorkTracking(state);
  tracking.detectionSeconds = 60;
  tracking.workApps = ['Obsidian'];
  assert.equal(processWorkActivitySample(state, { activeSeconds: 30, apps: { Obsidian: 30 } }, 31_000).type, 'candidate');
  const result = processWorkActivitySample(state, { activeSeconds: 30, apps: { Obsidian: 30 } }, 61_000);
  assert.equal(result.type, 'suggestion');
  assert.equal(result.prompt.app, 'Obsidian');
  assert.equal(acceptWorkSuggestion(state, 61_000).ok, true);
  assert.equal(tracking.active, true);
  assert.equal(tracking.sessionSeconds, 60);
});

test('active work automatically pauses and returns a record when the system reports idle', () => {
  const state = createInitialState(1000);
  const tracking = startManualWorkTracking(state, 1000);
  tracking.sessionSeconds = 120;
  const result = processWorkActivitySample(state, { activeSeconds: 0, apps: {} }, 301_000);
  assert.equal(result.type, 'auto_paused');
  assert.equal(result.record.seconds, 120);
  assert.equal(tracking.active, false);
  assert.equal(tracking.paused, true);
});

test('dismissing a work suggestion clears the candidate and applies a cooldown', () => {
  const state = createInitialState(1000);
  const tracking = ensureWorkTracking(state);
  tracking.prompt = { mode: 'start', app: 'Xcode', detectedSeconds: 180 };
  tracking.candidateSeconds = 180;
  dismissWorkSuggestion(state, 5000);
  assert.equal(tracking.prompt, null);
  assert.equal(tracking.candidateSeconds, 0);
  assert.equal(tracking.dismissUntil, 7_205_000);
});
