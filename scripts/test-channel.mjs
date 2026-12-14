// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-channel.mjs —— 通道规范化（2026-12-14 P1）
 *
 * 钉住：
 *   1) 格式：缺 from/to/summary 直接拒（可见失败）
 *   2) 摘要 ≤120 字（超了截断，不拒绝）
 *   3) 入队有容量上限，超了丢最旧的
 *   4) 回执留痕（不是删除）
 *   5) 通道统计（backlog / delivered）
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const ch = await import('file:///' + path.join(REPO, 'memory-core', 'channel.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };

// 1) 格式
ok(ch.normalizeMessage({ from: 'a', to: 'b', summary: 'hi' }) !== null, '合法消息通过');
ok(ch.normalizeMessage({ from: '', to: 'b', summary: 'hi' }) === null, '缺 from 拒绝');
ok(ch.normalizeMessage({ from: 'a', to: 'b', summary: '' }) === null, '缺 summary 拒绝');

// 2) 摘要截断
const long = ch.normalizeMessage({ from: 'a', to: 'b', summary: 'x'.repeat(300) });
ok(long.summary.length <= ch.SUMMARY_MAX, `摘要 ≤ ${ch.SUMMARY_MAX} 字（${long.summary.length}）`);

// 3) 容量上限
let q = [];
for (let i = 0; i < 5; i += 1) {
  const r = ch.enqueue(q, { from: 'a', to: 'b', summary: 'm' + i }, { capacity: 3 });
  q = r.queue;
}
ok(q.length === 3, '容量上限 3 生效');
ok(!q.some((m) => m.summary === 'm0'), '最旧的被丢弃');

// 4) 回执留痕
const msg = q[0];
const ack = ch.acknowledge(q, [msg.id]);
ok(ack.changed === 1, '回执命中 1 条');
ok(ack.queue.find((m) => m.summary === msg.summary).deliveredAt > 0, '回执后有 deliveredAt');

// 5) 统计
const stats = ch.channelStats(ack.queue);
ok(stats.total === 3 && stats.delivered === 1 && stats.backlog === 2, '统计正确（3/1/2）');

// 6) pendingFor
const pending = ch.pendingFor(ack.queue, 'b');
ok(pending.length === 2, '待处理只列未回执的');

console.log(`\n通道规范化：${pass} 项通过`);
