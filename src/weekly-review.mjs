import { localDateKey } from './core.mjs';

export function startOfWeek(anchor = Date.now()) {
  const date = new Date(anchor);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date;
}

export function weekDateKeys(anchor = Date.now()) {
  const start = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    return localDateKey(date.getTime());
  });
}

export function weeklySummary(state, anchor = Date.now()) {
  const keys = weekDateKeys(anchor);
  const keySet = new Set(keys);
  const activities = (state.activityLog || []).filter((entry) => entry.createdAt && keySet.has(localDateKey(entry.createdAt)));
  const completedTodos = (state.todos || [])
    .filter((todo) => todo.completed && todo.completedAt && keySet.has(localDateKey(todo.completedAt)))
    .sort((a, b) => Number(b.completedAt) - Number(a.completedAt));
  const days = keys.map((dateKey) => {
    const entries = activities.filter((entry) => localDateKey(entry.createdAt) === dateKey);
    const workMinutes = Math.round(entries.filter((entry) => ['focus', 'work_session'].includes(entry.type)).reduce((sum, entry) => sum + Number(entry.durationMs || 0), 0) / 60000);
    return {
      dateKey,
      workMinutes,
      completedCount: completedTodos.filter((todo) => localDateKey(todo.completedAt) === dateKey).length,
      hydrationCount: entries.filter((entry) => entry.type === 'hydrate').length,
      movementCount: entries.filter((entry) => ['move', 'break'].includes(entry.type)).length
    };
  });
  const appTotals = {};
  for (const dateKey of keys) {
    for (const [name, seconds] of Object.entries(state.usageStats?.[dateKey]?.apps || {})) {
      appTotals[name] = (appTotals[name] || 0) + Number(seconds || 0);
    }
  }
  const topApps = Object.entries(appTotals).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, seconds]) => ({ name, minutes: Math.round(seconds / 60) }));
  const focusCount = activities.filter((entry) => entry.type === 'focus').length;
  const workMinutes = days.reduce((sum, day) => sum + day.workMinutes, 0);
  return {
    startKey: keys[0],
    endKey: keys[6],
    days,
    completedTodos,
    completedCount: completedTodos.length,
    workMinutes,
    focusCount,
    hydrationCount: days.reduce((sum, day) => sum + day.hydrationCount, 0),
    movementCount: days.reduce((sum, day) => sum + day.movementCount, 0),
    topApps,
    busiestDay: days.reduce((best, day) => day.workMinutes > best.workMinutes ? day : best, days[0])
  };
}
