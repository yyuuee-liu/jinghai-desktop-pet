import test from 'node:test';
import assert from 'node:assert/strict';
import { agendaSummary, groupCompletedTodosByDate, sortOpenTodos } from '../src/todo-agenda.mjs';

test('open todos prioritize the nearest deadline and leave undated tasks last', () => {
  const todos = [
    { id: 'undated', completed: false, createdAt: 30 },
    { id: 'later', completed: false, dueAt: '2026-09-05T10:00:00.000Z' },
    { id: 'sooner', completed: false, dueAt: '2026-09-04T10:00:00.000Z' }
  ];
  assert.deepEqual(sortOpenTodos(todos).map((todo) => todo.id), ['sooner', 'later', 'undated']);
});

test('completed todos are grouped by completion day with newest days first', () => {
  const groups = groupCompletedTodosByDate([
    { id: 'old', completed: true, completedAt: new Date(2026, 8, 1, 10).getTime() },
    { id: 'new-a', completed: true, completedAt: new Date(2026, 8, 3, 9).getTime() },
    { id: 'new-b', completed: true, completedAt: new Date(2026, 8, 3, 8).getTime() }
  ]);
  assert.deepEqual(groups.map((group) => [group.dateKey, group.items.map((todo) => todo.id)]), [
    ['2026-09-03', ['new-a', 'new-b']],
    ['2026-09-01', ['old']]
  ]);
});

test('today agenda summary counts only today work and completions', () => {
  const now = new Date(2026, 8, 3, 12).getTime();
  const yesterday = new Date(2026, 8, 2, 12).getTime();
  const state = {
    todos: [
      { id: 'open', title: '写完说明', completed: false, dueAt: new Date(2026, 8, 3, 18).toISOString() },
      { id: 'done', completed: true, completedAt: now - 1000 },
      { id: 'old', completed: true, completedAt: yesterday }
    ],
    activityLog: [
      { type: 'focus', createdAt: now - 2000, durationMs: 25 * 60000 },
      { type: 'work_session', createdAt: now - 1000, durationMs: 10 * 60000 },
      { type: 'focus', createdAt: yesterday, durationMs: 90 * 60000 }
    ]
  };
  const summary = agendaSummary(state, now);
  assert.equal(summary.primaryTodo.id, 'open');
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.openCount, 1);
  assert.equal(summary.workMinutes, 35);
});
