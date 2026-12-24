// SPDX-License-Identifier: MIT
// 新区间框架（2026-12-17）：先建框架、打标签，慢慢补
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { REGIONS, NEW_REGION_IDS, regionEnabled } = await import(`file:///${path.join(REPO, 'memory-core', 'region.js').replace(/\\/g, '/')}`);
const { normalizeCard } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-card.js').replace(/\\/g, '/')}`);
const { renderLayeredPrompt } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);

// 1) 预留区都在、默认关、不注入、各带标签
for (const id of NEW_REGION_IDS) {
  const r = REGIONS[id];
  assert.ok(r, `缺少预留区 ${id}`);
  assert.equal(r.inject, false, `${id} 默认不注入`);
  assert.ok(r.label && Array.isArray(r.tags) && r.tags.length, `${id} 要有中文名和标签`);
  assert.equal(regionEnabled(id), r.enabled === true, `${id} regionEnabled 与 enabled 一致`);
}
// 老区不受影响
for (const id of ['wm', 'em', 'sm', 'pm', 'so']) assert.ok(REGIONS[id] && regionEnabled(id));

// 2) 打标签的记录归一化后不丢 region/tags
const now = new Date().toISOString();
const card = normalizeCard({ records: [{
  id: 'p1', text: '明天下午三点提醒主人开会', kind: 'promise', region: 'prospective',
  tags: ['待办', '承诺'], createdAt: now, lastSeenAt: now,
}] });
assert.equal(card.records[0].region, 'prospective', '新区间的 region 不能被洗掉');
assert.deepEqual(card.records[0].tags, ['待办', '承诺'], '标签要保留');

// 3) 预留区记录暂不进注入（近期的也不进）
const r = renderLayeredPrompt({ records: [{
  id: 'p1', text: '明天下午三点提醒主人开会', kind: 'promise', region: 'prospective',
  tags: ['待办'], createdAt: now, lastSeenAt: now, hits: [now],
}] }, { scene: 'chat', now: Date.now() });
assert.ok(!r.text.includes('提醒主人开会'), '预留区默认不进注入');

// 4) 现有 em 近期记录照常进注入（没被新过滤误伤）
const r2 = renderLayeredPrompt({ records: [{
  id: 'e1', text: '今天和主人聊了很久关于记忆系统的事情', kind: 'event', region: 'em',
  createdAt: now, lastSeenAt: now, hits: [now],
}] }, { scene: 'chat', now: Date.now() });
assert.ok(r2.text.includes('记忆系统'), '现有 em 注入不受影响');

console.log('✅ 新区间框架：预留区标签/默认关/不进注入/老区不受影响 通过');
