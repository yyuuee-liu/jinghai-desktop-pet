const ENTRY_ID = /^[a-z0-9][a-z0-9_-]{2,80}$/i;

export function validateCharacterArchive(database) {
  const errors = [];
  if (!database || database.schema_version !== 1 || !Array.isArray(database.characters)) {
    return ['人物档案文件格式无效'];
  }
  const characterIds = new Set();
  const entryIds = new Set();
  for (const character of database.characters) {
    if (!ENTRY_ID.test(character.character_id || '')) errors.push('人物档案 character_id 格式无效');
    if (characterIds.has(character.character_id)) errors.push(`人物档案角色重复：${character.character_id}`);
    characterIds.add(character.character_id);
    if (!character.display_name || !Array.isArray(character.entries)) errors.push(`${character.character_id || '未命名角色'}缺少姓名或档案条目`);
    for (const entry of character.entries || []) {
      if (!ENTRY_ID.test(entry.entry_id || '')) errors.push(`${character.character_id} 的档案 ID 格式无效`);
      if (entryIds.has(entry.entry_id)) errors.push(`人物档案 ID 重复：${entry.entry_id}`);
      entryIds.add(entry.entry_id);
      if (!entry.title || !['fields', 'ratings', 'prose'].includes(entry.kind)) errors.push(`${entry.entry_id || '未命名档案'}缺少标题或类型无效`);
      if (!Number.isFinite(entry.unlock_trust) || entry.unlock_trust < 0 || entry.unlock_trust > 100) errors.push(`${entry.entry_id || '未命名档案'}的亲密度条件无效`);
      if (entry.kind === 'fields' && (!Array.isArray(entry.fields) || !entry.fields.length)) errors.push(`${entry.entry_id}缺少字段内容`);
      if (entry.kind === 'ratings' && (!Array.isArray(entry.ratings) || !entry.ratings.length)) errors.push(`${entry.entry_id}缺少评估内容`);
      if (entry.kind === 'prose' && (!Array.isArray(entry.paragraphs) || !entry.paragraphs.length)) errors.push(`${entry.entry_id}缺少正文内容`);
    }
  }
  return errors;
}

export function archiveCharacter(database, characterId) {
  return (database?.characters || []).find((character) => character.character_id === characterId) || null;
}

export function archiveEntry(database, entryId) {
  for (const character of database?.characters || []) {
    const entry = (character.entries || []).find((item) => item.entry_id === entryId);
    if (entry) return { ...entry, character_id: character.character_id, character_name: character.display_name };
  }
  return null;
}

export function archiveEntryIsUnlocked(state, entry, characterId) {
  return Number(state?.bonds?.[characterId]?.trust || 0) >= Number(entry?.unlock_trust || 0);
}

export function syncArchiveUnlocks(state, database, now = Date.now()) {
  state.archiveProgress ||= {};
  const newlyUnlocked = [];
  for (const character of database?.characters || []) {
    for (const entry of character.entries || []) {
      if (!archiveEntryIsUnlocked(state, entry, character.character_id)) continue;
      const existed = Boolean(state.archiveProgress[entry.entry_id]);
      state.archiveProgress[entry.entry_id] ||= {
        characterId: character.character_id,
        unlockedAt: now,
        firstReadAt: null,
        lastReadAt: null
      };
      if (!existed && entry.unlock_trust > 0) newlyUnlocked.push(entry.entry_id);
    }
  }
  return newlyUnlocked;
}

export function markArchiveRead(state, entryId, now = Date.now()) {
  const progress = state?.archiveProgress?.[entryId];
  if (!progress) return false;
  progress.firstReadAt ||= now;
  progress.lastReadAt = now;
  return true;
}

export function archiveEntryIsUnread(state, entryId) {
  const progress = state?.archiveProgress?.[entryId];
  return Boolean(progress?.unlockedAt && !progress.firstReadAt);
}
