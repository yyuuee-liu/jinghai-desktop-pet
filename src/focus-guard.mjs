export function ensureFocusGuard(state) {
  state.focus ||= {};
  const focus = state.focus;
  focus.paused = Boolean(focus.paused);
  focus.pausedAt = Number(focus.pausedAt || 0) || null;
  focus.pauseReason = String(focus.pauseReason || "");
  focus.pausedRemainingMs = focus.pausedRemainingMs == null
    ? null
    : Number.isFinite(Number(focus.pausedRemainingMs)) ? Math.max(0, Number(focus.pausedRemainingMs)) : null;
  focus.accumulatedElapsedMs = Math.max(0, Number(focus.accumulatedElapsedMs || 0));
  return focus;
}

export function pauseFocus(state, now = Date.now(), reason = "idle") {
  const focus = ensureFocusGuard(state);
  if (!focus.active || !focus.startedAt) return null;
  const segmentDurationMs = Math.max(0, now - Number(focus.startedAt));
  const remainingMs = focus.timerMode === "countdown"
    ? Math.max(0, Number(focus.endsAt || now) - now)
    : null;
  focus.accumulatedElapsedMs += segmentDurationMs;
  focus.active = false;
  focus.paused = true;
  focus.pausedAt = now;
  focus.pauseReason = reason;
  focus.pausedRemainingMs = remainingMs;
  focus.startedAt = null;
  focus.endsAt = null;
  return { segmentDurationMs, remainingMs, phase: focus.phase, timerMode: focus.timerMode, linkedTodoId: focus.linkedTodoId, reason, endedAt: now };
}

export function resumeFocus(state, now = Date.now()) {
  const focus = ensureFocusGuard(state);
  if (!focus.paused) return false;
  focus.active = true;
  focus.paused = false;
  focus.startedAt = now;
  focus.endsAt = focus.timerMode === "countdown" ? now + Math.max(0, Number(focus.pausedRemainingMs || 0)) : null;
  focus.pausedAt = null;
  focus.pauseReason = "";
  focus.pausedRemainingMs = null;
  return true;
}

export function clearPausedFocus(state) {
  const focus = ensureFocusGuard(state);
  focus.active = false;
  focus.paused = false;
  focus.startedAt = null;
  focus.endsAt = null;
  focus.pausedAt = null;
  focus.pauseReason = "";
  focus.pausedRemainingMs = null;
  focus.accumulatedElapsedMs = 0;
  focus.linkedTodoId = null;
  return focus;
}
