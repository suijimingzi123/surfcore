// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-memory-classify.mjs —— 记录分类与注入偏好（2026-12-13 效果修复）
 *
 * 钉住四件事：
 *   1) 事实句 → kind=fact
 *   2) 承诺/冲突/初次 优先级高于事实
 *   3) 新记录带 scene/domain（B站 → bili，其余 chat）
 *   4) 注入时事实优先，且跳过图片/@/过短噪声
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mem = await import('file:///' + path.join(REPO, 'memory-core', 'memory-card.js').replace(/\\/g, '/'));
const layered = await import('file:///' + path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };

const card = mem.createEmptyCard();
const add = (text, scope = 'qq') => mem.addMemoryRecord(card, { source: 'test', sourceId: text, text, scope, isOwner: true }, {}, Date.now()).record;

ok(add('我喜欢紫色，衣服也常买紫色').kind === 'fact', '偏好句 → fact');
ok(add('她生日是 12 月 3 日，喜欢安静地过').kind === 'fact', '生日 → fact');
ok(add('我答应你下次一定记得吃饭').kind === 'promise', '承诺优先于事实');
ok(add('我们吵架了，还没和好').kind === 'conflict', '冲突优先');
ok(add('今天群里有人问吃什么，聊了半天').kind === 'owner', '闲聊不算事实');
ok(add('这个视频讲睡眠和记忆', 'bili').scene === 'bili', 'B站记录 scene=bili');
ok(add('这个视频讲睡眠和记忆', 'bili').domain === 'bili', 'B站记录 domain=bili');
ok(add('随便一条生活记录，长度足够长', 'qq').scene === 'chat', 'QQ记录 scene=chat');

// 注入：事实优先 + 噪声跳过
const now = Date.now();
const text = layered.renderLayeredPrompt({
  records: [
    { id: '1', layer: 'episodic', kind: 'owner', text: '今天群里有人问吃什么，聊了半天', scene: 'chat', createdAt: new Date(now - 3600_000).toISOString() },
    { id: '2', layer: 'episodic', kind: 'owner', text: '她发了一张照片[图片]', scene: 'chat', createdAt: new Date(now - 1800_000).toISOString() },
    { id: '3', layer: 'episodic', kind: 'fact', text: '她最喜欢的颜色是紫色，衣服也常买紫色', scene: 'chat', createdAt: new Date(now - 2 * 86_400_000).toISOString() },
  ],
}, { now, scene: 'chat', limits: { maxChars: 400 } }).text;

ok(text.includes('紫色'), '注入里出现事实（事实优先）');
ok(!text.includes('[图片]'), '注入里跳过图片噪声');

console.log(`\n分类与注入偏好：${pass} 项通过`);
