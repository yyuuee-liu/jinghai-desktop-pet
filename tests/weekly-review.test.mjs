import test from 'node:test';
import assert from 'node:assert/strict';
import { startOfWeek, weekDateKeys, weeklySummary } from '../src/weekly-review.mjs';

test('weekly review always starts on Monday and includes seven local dates', () => {
  const anchor = new Date(2026, 8, 3, 12).getTime();
  assert.equal(startOfWeek(anchor).getDay(), 1);
  assert.deepEqual(weekDateKeys(anchor), ['2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06']);
});

test('weekly summary combines todos work wellbeing and app totals without changing state', () => {
  const anchor = new Date(2026, 8, 3, 12).getTime();
  const monday = new Date(2026, 7, 31, 10).getTime();
  const thursday = new Date(2026, 8, 3, 11).getTime();
  const state = {
    todos: [{ id: 'done', title: '周报', completed: true, completedAt: thursday }],
    activityLog: [
      { type: 'focus', createdAt: monday, durationMs: 25 * 60000 },
      { type: 'work_session', createdAt: thursday, durationMs: 35 * 60000 },
      { type: 'hydrate', createdAt: thursday },
      { type: 'move', createdAt: thursday }
    ],
    usageStats: {
      '2026-09-03': { apps: { Obsidian: 1800, Figma: 600 } },
      '2026-09-01': { apps: { Obsidian: 600 } }
    }
  };
  const before = structuredClone(state);
  const summary = weeklySummary(state, anchor);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.workMinutes, 60);
  assert.equal(summary.focusCount, 1);
  assert.equal(summary.hydrationCount, 1);
  assert.equal(summary.movementCount, 1);
  assert.deepEqual(summary.topApps[0], { name: 'Obsidian', minutes: 40 });
  assert.deepEqual(state, before);
});
