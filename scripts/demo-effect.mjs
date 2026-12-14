// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of surfcore

/**
 * demo-effect.mjs —— 记忆系统"用起来到底怎么样"的端到端演示（2026-12-13）
 *
 * 只读真卡 + 内存里加一条虚构记忆，不写任何真实数据。
 * 打印四个问题：
 *   1) 现在她看到什么
 *   2) 新记一件事，下一次会不会出现
 *   3) 过 60 天还会不会在"近期"里
 *   4) 夜刀会把多少条判成久不使用
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CARD = path.join(os.homedir(), '.dsh', 'surfcore', 'characters', 'char-mvtlbkwp', 'memory', 'memory-card.json');

const { renderLayeredPrompt } = await import('file:///' + path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/'));
const { markDormant } = await import('file:///' + path.join(REPO, 'memory-core', 'knife.js').replace(/\\/g, '/'));

const card = JSON.parse(fs.readFileSync(CARD, 'utf8'));
const now = Date.now();

const render = (c, t, scene = 'chat') => renderLayeredPrompt(c, { now: t, scene, limits: { maxChars: 400 } });

console.log('=== 1) 现在她看到什么 ===');
const r0 = render(card, now);
console.log('字数: ' + r0.text.length);
console.log(r0.text);

console.log('\n=== 2) 新记一件事，下一次出现吗 ===');
const testCard = JSON.parse(JSON.stringify(card));
testCard.records.push({
  id: 'demo-' + now,
  layer: 'episodic',
  kind: 'fact',
  text: '暗号测试：她最喜欢的颜色是紫色河马色',
  scene: 'chat',
  createdAt: new Date(now - 60_000).toISOString(),
  lastSeenAt: new Date(now - 60_000).toISOString(),
  domain: 'life',
});
const r1 = render(testCard, now);
console.log('是否出现「紫色河马」: ' + (r1.text.includes('紫色河马') ? '✅ 出现' : '❌ 没出现'));
const idx = r1.text.indexOf('紫色河马');
if (idx >= 0) console.log('出现位置上下文: …' + r1.text.slice(Math.max(0, idx - 40), idx + 30).replace(/\n/g, ' ') + '…');
console.log('字数: ' + r1.text.length);

console.log('\n=== 3) 过 60 天，它还在"近期"里吗 ===');
const r2 = render(testCard, now + 60 * 86_400_000);
console.log('60 天后还在注入里: ' + (r2.text.includes('紫色河马') ? '在（应为不在）' : '✅ 已淡出'));
console.log('60 天后字数: ' + r2.text.length);

console.log('\n=== 4) 夜刀（模拟 90 天后）===');
const dormant = markDormant(card.records ?? [], { now: now + 90 * 86_400_000 });
console.log('会判为久不使用: ' + dormant.length + ' / ' + (card.records?.length ?? 0));
console.log('注意：只是标记，不删、不影响注入');
