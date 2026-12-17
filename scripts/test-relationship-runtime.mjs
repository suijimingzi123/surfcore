// SPDX-License-Identifier: MIT
// 关系随聊天变化：信号识别、冲突降级、安慰升级、标签（2026-12-15）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectSignal, applyChatToRelationship, setRelationTag,
} from '../memory-core/relationship-runtime.js';
import { loadRelationships, saveRelationships, ensureRelation } from '../memory-core/relationship-store.js';

// ① 信号识别
assert.equal(detectSignal('我们吵架吧，绝交'), 'conflict');
assert.equal(detectSignal('别说了，不想聊这个'), 'boundaryViolation');
assert.equal(detectSignal('谢谢，抱抱你'), 'support');
assert.equal(detectSignal('今天方舟打到第几关了'), null);
console.log('  ✅ 信号识别');

// ② 冲突 → 降级；安慰 → 升级（用真实 recordInteraction）
const data = { version: 1, relations: [] };
const owner = ensureRelation(data, { personId: 'u1', name: '测试人', platform: 'qq', now: 1 });
owner.intimacy = 65; owner.trust = 55;
owner.tier = 'close';

const before = { intimacy: owner.intimacy, trust: owner.trust };
const r1 = applyChatToRelationship(data, { personId: 'u1', name: '测试人', text: '我们吵架吧，绝交', now: 2 });
assert.equal(r1.signal, 'conflict');
assert.ok(r1.relation.intimacy < before.intimacy, '冲突后 intimacy 要降：' + r1.relation.intimacy);
assert.ok(r1.relation.trust < before.trust, '冲突后 trust 要降：' + r1.relation.trust);
assert.ok(['close', 'friend'].includes(r1.relation.tier), '冲突后 tier 应该降级或保持：' + r1.relation.tier);
console.log('  ✅ 冲突降级：intimacy ' + before.intimacy + '→' + r1.relation.intimacy + '，trust ' + before.trust + '→' + r1.relation.trust + '，tier=' + r1.relation.tier);

const r2 = applyChatToRelationship(data, { personId: 'u1', name: '测试人', text: '谢谢，抱抱', now: 3 });
assert.equal(r2.signal, 'support');
assert.ok(r2.relation.intimacy > r1.relation.intimacy, '安慰后要回升');
console.log('  ✅ 安慰回升');

// ③ 没信号的消息不动数值，只刷 lastInteractionAt
const r3 = applyChatToRelationship(data, { personId: 'u1', name: '测试人', text: '今天天气不错', now: 4 });
assert.equal(r3.signal, null);
assert.equal(r3.relation.lastInteractionAt, 4);
console.log('  ✅ 没信号不乱改');

// ④ 标签（不绝对）
const rel = setRelationTag(data, { personId: 'u1', name: '测试人', tag: '傲娇', now: 5 });
assert.ok(rel.tags.includes('傲娇'));
const rel2 = setRelationTag(data, { personId: 'u1', name: '测试人', tag: '傲娇', now: 6 });
assert.equal(rel2.tags.filter((t) => t === '傲娇').length, 1, '重复标签只能一次');
console.log('  ✅ 标签可加、可去重');

// ⑤ 存盘读回（仓库 state 用临时目录）
const tmp = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'rel-'));
saveRelationships(tmp, data, 7);
const back = loadRelationships(tmp);
assert.equal(back.relations.length, 1);
assert.deepEqual(back.relations[0].tags, ['傲娇']);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('  ✅ 存盘读回');

// ⑥ 接线有没有接上（静态）
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const bridge = fs.readFileSync(path.join(repo, 'src', 'bridge.js'), 'utf8');
assert.ok(bridge.includes('applyChatToRelationship'), 'bridge 要调用 applyChatToRelationship');
const mcp = fs.readFileSync(path.join(repo, 'src', 'mcp-snowluma-safe.js'), 'utf8');
assert.ok(mcp.includes("'qq_relationship'"), 'MCP 要有 qq_relationship 工具');
assert.ok(mcp.includes("qq_relationship: 'memory'"), 'qq_relationship 要挂权限');
console.log('  ✅ 接线静态检查');

console.log('  ✅ 关系运行时通过');
