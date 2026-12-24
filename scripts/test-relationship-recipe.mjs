// SPDX-License-Identifier: MIT
// 关系信号「基因/配方」可配置测试（2026-12-23）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = await import(`file:///${path.join(REPO, 'memory-core', 'relationship.js').replace(/\\/g, '/')}`);
const store = await import(`file:///${path.join(REPO, 'memory-core', 'relationship-store.js').replace(/\\/g, '/')}`);
const runtime = await import(`file:///${path.join(REPO, 'memory-core', 'relationship-runtime.js').replace(/\\/g, '/')}`);
const now = Date.parse('2026-12-23T14:00:00+08:00');

// 默认不变：support +2.5 亲密，信任 +1.25
const r0 = rel.recordInteraction(rel.createRelation({ personId: 'p0', now }), { type: 'support' }, now);
assert.equal(r0.intimacy, 2.5);
assert.equal(r0.trust, 10 + 1.25);

// 配方覆盖权重与 trust 变化率
const r1 = rel.recordInteraction(rel.createRelation({ personId: 'p1', now }), { type: 'support' }, now, {
  weights: { support: 10 }, trust: { positiveRate: 1 },
});
assert.equal(r1.intimacy, 10);
assert.equal(r1.trust, 20);

// 存储保留 data.config 并传给 applyInteraction
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-recipe-'));
try {
  const data = store.loadRelationships(dir);
  data.config = { relationship: { weights: { support: 10 }, trust: { positiveRate: 1 } } };
  store.saveRelationships(dir, data, now);
  const loaded = store.loadRelationships(dir);
  assert.deepEqual(loaded.config, data.config);
  const next = store.applyInteraction(loaded, { personId: 'p2', name: 'x', signal: { type: 'support' }, now });
  assert.equal(next.intimacy, 10);
  assert.equal(next.trust, 20);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// 运行时也读 data.config.relationship
const data2 = { version: 1, relations: [], config: { relationship: { weights: { support: 10 }, trust: { positiveRate: 1 } } } };
const out = runtime.applyChatToRelationship(data2, { personId: 'p3', text: '谢谢', now });
assert.equal(out.signal, 'support');
assert.equal(out.relation.intimacy, 10);

console.log('✅ 关系信号可配置：默认不变/权重与trust覆盖/存储保留/runtime 通过');
