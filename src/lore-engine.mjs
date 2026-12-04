import { localDateKey } from './core.mjs';

const CHARACTER_TO_LORE = {
  lan_qingqiu: 'lan_qingqiu',
  lin_cang: 'lin_cang',
  xu_tuan: 'xu_tuan',
  karlie_bernadotte: 'carly'
};

const NEVER_RANDOM = /never random|never casual idle|plot recall only|explicit .* only/i;

export function createLoreState(now = Date.now()) {
  return {
    enabled: true,
    unlockedWorldlines: ['mirror_sea'],
    knownFacts: [],
    traumaConsent: false,
    privateMode: false,
    archiveVariants: false,
    lastUserActivityAt: now,
    intervalMinutes: 30,
    dailyLimit: 16,
    nextRecallAt: now + 30 * 60_000,
    dailyDate: localDateKey(now),
    dailyCount: 0,
    eventCooldowns: {},
    lineCooldowns: {},
    lastRecall: null
  };
}

function stageAllows(required, trust) {
  const minimum = { trusted: 25, close: 60 }[required] || 0;
  return trust >= minimum;
}

function worldlineAllows(event, loreState) {
  if (event.worldline === 'mirror_sea') return true;
  if (event.worldline === 'lachniss_to_mirror_sea') return loreState.unlockedWorldlines.includes('lachniss');
  return loreState.unlockedWorldlines.includes(event.worldline);
}

function eventAllows(event, loreState, trust, now, defaults) {
  const unlock = event.unlock || {};
  if (!worldlineAllows(event, loreState)) return false;
  if (NEVER_RANDOM.test(event.recall_policy || '')) return false;
  if (unlock.trauma_consent && !loreState.traumaConsent) return false;
  if (unlock.requires_variant && !loreState.archiveVariants) return false;
  if (unlock.requires_fact_known && !loreState.knownFacts.includes(unlock.requires_fact_known)) return false;
  if (unlock.bond_stage_min && !stageAllows(unlock.bond_stage_min, trust)) return false;
  if (Number(unlock.memory_recovery_min || 0) > trust) return false;
  if (unlock.private_mode && trust <= 90) return false;
  const eventCooldown = Number(defaults.same_event_cooldown_hours || 24) * 3_600_000;
  if (now - Number(loreState.eventCooldowns[event.event_id] || 0) < eventCooldown) return false;
  return true;
}

export function selectLoreRecall(database, state, characterId, now = Date.now(), random = Math.random) {
  if (!database?.events?.length || !state.lore?.enabled) return null;
  const defaults = database.runtime_defaults || {};
  if (defaults.do_not_interrupt_focus_mode !== false && state.focus?.active) return null;
  const loreState = state.lore;
  const today = localDateKey(now);
  const dailyCount = loreState.dailyDate === today ? Number(loreState.dailyCount || 0) : 0;
  if (dailyCount >= Number(loreState.dailyLimit || defaults.max_lore_recalls_per_day || 16)) return null;
  if (now < Number(loreState.nextRecallAt || 0)) return null;

  const loreCharacterId = CHARACTER_TO_LORE[characterId] || characterId;
  const trust = Number(state.bonds?.[characterId]?.trust || 0);
  const lineCooldown = Number(defaults.same_line_cooldown_hours || 72) * 3_600_000;
  const candidates = [];

  for (const event of database.events) {
    if (!(event.participants || []).includes(loreCharacterId)) continue;
    if (!eventAllows(event, loreState, trust, now, defaults)) continue;
    event.idle_dialogue.forEach((set, setIndex) => {
      if (set.privacy !== 'public_safe') return;
      const bubbles = (set.bubbles || []).filter((bubble) => bubble.speaker === loreCharacterId).slice(0, Number(defaults.max_bubbles_per_recall || 2));
      if (!bubbles.length) return;
      const lineIds = bubbles.map((_, bubbleIndex) => `${event.event_id}:${setIndex}:${bubbleIndex}:${loreCharacterId}`);
      if (lineIds.some((lineId) => now - Number(loreState.lineCooldowns[lineId] || 0) < lineCooldown)) return;
      candidates.push({ eventId: event.event_id, title: event.title, worldline: event.worldline, mood: set.mood, lines: bubbles.map((bubble) => bubble.text), lineIds });
    });
  }

  if (!candidates.length) return null;
  return candidates[Math.floor(random() * candidates.length) % candidates.length];
}

export function recordLoreRecall(state, recall, now = Date.now()) {
  const today = localDateKey(now);
  if (state.lore.dailyDate !== today) {
    state.lore.dailyDate = today;
    state.lore.dailyCount = 0;
  }
  state.lore.dailyCount += 1;
  state.lore.nextRecallAt = now + Number(state.lore.intervalMinutes || 30) * 60_000;
  state.lore.eventCooldowns[recall.eventId] = now;
  for (const lineId of recall.lineIds) state.lore.lineCooldowns[lineId] = now;
  state.lore.lastRecall = { eventId: recall.eventId, title: recall.title, worldline: recall.worldline, at: now };
}

export function noteLoreActivity(state, now = Date.now()) {
  if (state.lore) state.lore.lastUserActivityAt = now;
}
