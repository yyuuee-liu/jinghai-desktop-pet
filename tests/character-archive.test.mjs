import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archiveCharacter, archiveEntryIsUnlocked, archiveEntryIsUnread, markArchiveRead, syncArchiveUnlocks, validateCharacterArchive } from '../src/character-archive.mjs';

const database = JSON.parse(readFileSync(new URL('../镜海人物档案_v1.json', import.meta.url), 'utf8'));

test('generated character archive contains seven complete character files', () => {
  assert.deepEqual(validateCharacterArchive(database), []);
  assert.equal(database.characters.length, 7);
  assert.ok(database.characters.every((character) => character.entries.length === 9));
  assert.ok(database.characters.every((character) => character.entries.every((entry) => !entry.title.includes('秘闻'))));
  assert.deepEqual(database.trust_scale, {
    initial: 0,
    source_25_percent: 13,
    source_50_percent: 25,
    source_100_percent: 50,
    source_150_percent: 75,
    source_200_percent: 100,
    source_full_value: 100
  });
});

test('archive entries unlock on the converted 100-point trust scale', () => {
  const state = { bonds: { lan_qingqiu: { trust: 12 } }, archiveProgress: {} };
  const character = archiveCharacter(database, 'lan_qingqiu');
  const entry = character.entries.find((item) => item.unlock_trust === 13);
  assert.equal(archiveEntryIsUnlocked(state, entry, 'lan_qingqiu'), false);
  state.bonds.lan_qingqiu.trust = 13;
  assert.equal(archiveEntryIsUnlocked(state, entry, 'lan_qingqiu'), true);
  assert.deepEqual(syncArchiveUnlocks(state, database, 1000), [entry.entry_id]);
  assert.deepEqual(syncArchiveUnlocks(state, database, 2000), []);
  assert.equal(archiveEntryIsUnread(state, entry.entry_id), true);
  assert.equal(markArchiveRead(state, entry.entry_id, 3000), true);
  assert.equal(state.archiveProgress[entry.entry_id].firstReadAt, 3000);
  assert.equal(archiveEntryIsUnread(state, entry.entry_id), false);
});
