// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-relationship-store.mjs —— 社交分区存储与注入（2026-12-14）
 *
 * 钉住：
 *   1) 无文件时返回空，不报错
 *   2) ensureRelation 会建陌生人；重复调用不重复建
 *   3) 互动写回并落盘（重新读能读到）
 *   4) 注入块只给当前对话对象，且短
 *   5) 时间降温会写回
 *   6) 概览按亲密度排序
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const store = await import('file:///' + path.join(REPO, 'memory-core', 'relationship-store.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-store-'));
const now = Date.now();

// 1) 空
const empty = store.loadRelationships(TMP);
ok(Array.isArray(empty.relations) && empty.relations.length === 0, '无文件时返回空');

// 2) 建陌生人 + 幂等
let data = { version: 1, relations: [] };
const r1 = store.ensureRelation(data, { personId: 'u1', name: '小明', now });
ok(r1.tier === 'stranger', '新人是陌生人');
const again = store.ensureRelation(data, { personId: 'u1', name: '小明', now });
ok(data.relations.length === 1, '重复调用不会建第二个');

// 3) 互动 + 落盘
store.applyInteraction(data, { personId: 'u1', name: '小明', signal: { type: 'selfDisclosure', depth: 3, topics: ['家庭'] }, now });
store.saveRelationships(TMP, data, now);
const loaded = store.loadRelationships(TMP);
ok(loaded.relations.length === 1, '落盘后能读回');
ok(loaded.relations[0].intimacy > 0, '亲密度已增加');
ok(loaded.relations[0].disclosure.topics.includes('家庭'), '披露话题被记住');

// 4) 注入块
const block = store.renderRelationshipBlock(loaded, { personId: 'u1' });
ok(block.includes('这个人的关系'), '注入块有标题');
ok(block.length <= 140, '注入块很短（≤140 字）');
ok(store.renderRelationshipBlock(loaded, { personId: 'nobody' }) === '', '不相关的人不注入');

// 5) 时间降温
const before = loaded.relations[0].intimacy;
store.decayAll(loaded, now + 30 * 86_400_000);
ok(loaded.relations[0].intimacy <= before, '30 天后亲密度下降或不变');

// 6) 概览
const other = store.applyInteraction(loaded, { personId: 'u2', name: '小红', signal: { type: 'support' }, now });
store.saveRelationships(TMP, loaded, now);
const overview = store.relationshipOverview(loaded);
ok(overview.length === 2 && overview[0].intimacy >= overview[1].intimacy, '概览按亲密度排序');
ok(overview.every((x) => typeof x.tier === 'string'), '概览带层级');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n社交存储与注入：${pass} 项通过`);
