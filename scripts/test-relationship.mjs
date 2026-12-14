// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-relationship.mjs —— 社交分区（关系模型）测试（2026-12-14）
 *
 * 钉住行为：
 *   1) 新关系是陌生人
 *   2) 自我披露会升温，深度越大升得越多
 *   3) 冲突降温比善意升温更狠
 *   4) 信任不够时不许进"亲密/挚友"（防轻信）
 *   5) 越界会进 avoidTopics，且大幅降信任
 *   6) 长期不联系缓慢降温，但不掉回陌生人（有地板）
 *   7) 披露策略随层级变化
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const rel = await import('file:///' + path.join(REPO, 'memory-core', 'relationship.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };
const DAY = 86_400_000;
const now = Date.now();

// 1) 新关系
let r = rel.createRelation({ personId: 'u1', name: '小明', now });
ok(r.tier === 'stranger', '新关系是陌生人');
ok(rel.disclosurePolicy(r).maxDepth === 1, '陌生人的披露深度只有 1');

// 2) 自我披露升温（深度影响）
const r1 = rel.recordInteraction(r, { type: 'selfDisclosure', depth: 2 }, now);
const r2 = rel.recordInteraction(r, { type: 'selfDisclosure', depth: 5 }, now);
ok(r1.intimacy > r.intimacy, '自我披露会升温');
ok(r2.intimacy > r1.intimacy, '披露越深升温越多');

// 3) 冲突降得比善意升得快
const before = r2.intimacy;
const afterConflict = rel.recordInteraction(r2, { type: 'conflict' }, now).intimacy;
ok(before - afterConflict > 0, '冲突下降');
const afterSupport = rel.recordInteraction(r2, { type: 'support' }, now).intimacy;
ok(afterSupport - before < before - afterConflict, '善意升温幅度小于冲突降温幅度');

// 4) 信任不够不许进亲密
let high = { ...rel.createRelation({ personId: 'u2', now }), intimacy: 70, trust: 20 };
ok(rel.relationTier(high) === 'friend', '亲密度够但信任不足 → 压回朋友');
high = { ...high, trust: 60 };
ok(rel.relationTier(high) === 'close', '信任够 → 亲密');
let top = { ...rel.createRelation({ personId: 'u3', now }), intimacy: 95, trust: 50 };
ok(rel.relationTier(top) === 'close', '信任 50 不够进挚友');

// 5) 越界
const violated = rel.recordInteraction({ ...high, trust: 60 }, { type: 'boundaryViolation', topic: '前任' }, now);
ok(violated.boundaries.includes('前任'), '越界话题进 avoidTopics');
ok(rel.disclosurePolicy(violated).avoidTopics.includes('前任'), '披露策略会避开该话题');
ok(violated.trust < 60, '越界会降信任');

// 6) 时间降温有地板
const old = { ...rel.createRelation({ personId: 'u4', now: now - 365 * DAY }), intimacy: 60, tier: 'close' };
const decayed = rel.decayRelation(old, now);
ok(decayed.intimacy < 60, '长期不联系会降温');
ok(decayed.intimacy >= 6, '但不会掉回陌生人（有地板）');

// 7) 披露策略随层级
ok(rel.disclosurePolicy(r).maxDepth === 1, '陌生人深度 1');
const friendRel = { ...rel.createRelation({ personId: 'u5', now }), intimacy: 40, trust: 50 };
ok(rel.disclosurePolicy(friendRel).maxDepth === 3, '朋友深度 3');
ok(rel.summarizeRelation(friendRel).includes('朋友'), '概括里带层级');

console.log(`\n社交分区（关系模型）：${pass} 项通过`);
