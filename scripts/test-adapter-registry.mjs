// SPDX-License-Identifier: MIT
// 协议适配器注册表（平台 ports 层）2026-12-21
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = await import(`file:///${path.join(REPO, 'src', 'platform', 'adapter-registry.js').replace(/\\/g, '/')}`);

// ① 内置 onebot11
const ids = R.listAdapters().map((a) => a.id);
assert.ok(ids.includes('onebot11'));
assert.equal(R.adapterIdForConfig({ onebot: { httpUrl: 'http://x' } }), 'onebot11');
assert.equal(R.adapterIdForConfig({ snowluma: { httpUrl: 'http://x' } }), 'onebot11');
assert.equal(R.resolveAdapterConfig({ onebot: { httpUrl: 'http://x:1/', token: 't' } }).httpUrl, 'http://x:1');

// ② 未来协议：注册同形状 adapter 即可
R.registerAdapter('fake12', {
  capabilities: ['demo'],
  resolveConfig: (config) => ({ endpoint: config.fake12?.endpoint || '' }),
  createClient: (config) => ({ sendGroupMessage: async (gid, msg) => ({ gid, msg }) }),
  normalizeEvent: (raw) => ({ platform: 'fake12', channelId: raw.channel, senderId: raw.user, text: raw.text }),
});
const cfg = { adapter: 'fake12', fake12: { endpoint: 'x://a' } };
assert.equal(R.resolveAdapterConfig(cfg).endpoint, 'x://a');
const client = R.createAdapterClient(cfg);
assert.deepEqual(await client.sendGroupMessage(1, 'hi'), { gid: 1, msg: 'hi' });
assert.deepEqual(R.normalizeAdapterEvent(cfg, { channel: 'g1', user: 'u1', text: 'yo' }), { platform: 'fake12', channelId: 'g1', senderId: 'u1', text: 'yo' });

// ③ 未知协议：报错并列出已有 adapter
assert.throws(() => R.getAdapter('milky'), /未知协议适配器 milky/);
assert.throws(() => R.getAdapter(R.adapterIdForConfig({ onebot: { protocol: 'milky' } })), /未知协议适配器 milky/);

console.log('✅ 协议适配器注册表：OneBot11 内置 / 注册新协议 / 事件归一化 / 未知报错 通过');
