import fs from 'node:fs/promises';
import path from 'node:path';

const defaultPath = path.resolve(process.env.JINGHAI_STORE_PATH || 'server/data/runtime.json');

export async function loadStore(file = defaultPath) {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    parsed.licenses ||= [];
    parsed.usage ||= {};
    return parsed;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { version: 1, licenses: [], usage: {} };
  }
}

export async function saveStore(store, file = defaultPath) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(store, null, 2), { mode: 0o600 });
  await fs.rename(temporary, file);
}
