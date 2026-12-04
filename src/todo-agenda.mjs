import { localDateKey } from './core.mjs';

export function sortOpenTodos(todos = []) {
  return todos
    .filter((todo) => !todo.completed)
    .sort((a, b) => {
      if (!a.dueAt && !b.dueAt) return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      if (!a.dueAt) return 1;
      if (!b.dueAt) return -1;
      return new Date(a.dueAt) - new Date(b.dueAt);
    });
}

export function groupCompletedTodosByDate(todos = []) {
  const groups = new Map();
  const completed = todos
    .filter((todo) => todo.completed)
    .sort((a, b) => Number(b.completedAt || 0) - Number(a.completedAt || 0));

  for (const todo of completed) {
    const key = todo.completedAt ? localDateKey(todo.completedAt) : 'earlier';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(todo);
  }
  return [...groups.entries()].map(([dateKey, items]) => ({ dateKey, items }));
}

export function agendaSummary(state, now = Date.now()) {
  const dateKey = localDateKey(now);
  const openTodos = sortOpenTodos(state.todos || []);
  const completedToday = (state.todos || []).filter((todo) => todo.completed && todo.completedAt && localDateKey(todo.completedAt) === dateKey);
  const workMs = (state.activityLog || [])
    .filter((entry) => localDateKey(entry.createdAt) === dateKey && ['focus', 'work_session'].includes(entry.type))
    .reduce((sum, entry) => sum + Number(entry.durationMs || 0), 0);
  const nextDue = openTodos.find((todo) => todo.dueAt) || null;

  return {
    dateKey,
    primaryTodo: openTodos[0] || null,
    nextDue,
    openCount: openTodos.length,
    completedCount: completedToday.length,
    workMinutes: Math.round(workMs / 60000)
  };
}
