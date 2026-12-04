import { randomUUID } from 'node:crypto';
import { createActivationCode, normalizeActivationCode, sha256 } from './lib.mjs';
import { loadStore, saveStore } from './store.mjs';

const command = process.argv[2];
if (command !== 'create-code') {
  console.error('用法：npm run activation:create -- "朋友备注"');
  process.exit(1);
}
const label = String(process.argv[3] || '未命名测试者').slice(0, 60);
const code = createActivationCode();
const store = await loadStore();
store.licenses.push({
  id: randomUUID(),
  codeHash: sha256(normalizeActivationCode(code)),
  label,
  createdAt: Date.now(),
  expiresAt: null,
  revoked: false,
  maxDevices: 1,
  devices: [],
  dailyRequestLimit: null,
  monthlyTokenLimit: null
});
await saveStore(store);
console.log('激活码已创建（只显示这一次）：');
console.log(code);
console.log(`备注：${label}`);
