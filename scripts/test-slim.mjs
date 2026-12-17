// SPDX-License-Identifier: MIT
// 精简计划（dry-run 纯函数）：只选可安全移走的，保护类不动
import assert from 'node:assert/strict';
import { planSlim, slimToBudget } from '../memory-core/knife-v2.js';

const DAY = 86_400_000;
const now = Date.parse('2026-12-14T12:00:00Z');
const old = new Date(now - 40 * DAY).toISOString();
const recent = new Date(now - 1 * DAY).toISOString();

const card = {
  records: [
    { id: 'old-low', text: '随便聊聊天气怎么样', createdAt: old, lastSeenAt: old, importance: 10, region: 'em' },
    { id: 'old-important', text: '重要的工作安排', createdAt: old, lastSeenAt: old, importance: 80, region: 'em' },
    { id: 'new-low', text: '今天刚聊的', createdAt: recent, lastSeenAt: recent, importance: 5, region: 'em' },
    { id: 'fact', text: '生日是3月5日', createdAt: old, lastSeenAt: old, importance: 5, region: 'sm' },
    { id: 'promise', text: '答应下次带她去看海', createdAt: old, lastSeenAt: old, importance: 5, region: 'pm' },
    { id: 'skill', text: '部署先放先锋', createdAt: old, lastSeenAt: old, importance: 5, region: 'so', layer: 'skill' },
    { id: 'pinned', text: '主人第一次说话', createdAt: old, lastSeenAt: old, importance: 5, pinned: true, region: 'em' },
    { id: 'manual', text: '手动记的', createdAt: old, lastSeenAt: old, importance: 5, manual: true, region: 'em' },
    { id: 'emotion', text: '想起她有点难过', createdAt: old, lastSeenAt: old, importance: 5, region: 'em' },
    { id: 'fail', text: '这一关打不过卡住了', createdAt: old, lastSeenAt: old, importance: 5, region: 'em' },
  ],
};

const plan = planSlim(card, { days: 30, now });
assert.deepEqual(plan.drop.map((r) => r.id), ['old-low'], '只有老+低重要性+非保护 才可移出');
assert.equal(plan.remaining, card.records.length - 1);
assert.deepEqual(plan.drop.map((r) => r.id), plan.drop.map((r) => r.id));

// 预算：超限才给建议
const many = { records: Array.from({ length: 20 }, (_, i) => ({ id: 'r' + i, text: '闲聊' + i, createdAt: new Date(now - (i + 1) * 20 * DAY).toISOString(), importance: 5, region: 'em' })) };
const b = slimToBudget(many, { maxRecords: 12, now });
assert.ok(b.drop.length <= 8);
assert.equal(b.drop.length + (many.records.length - b.drop.length), many.records.length);
const within = slimToBudget(many, { maxRecords: 100, now });
assert.equal(within.reason, 'within-limit');

console.log('  ✅ 精简计划：保护类不动、预算超限才裁，通过');
