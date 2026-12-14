// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-context-budget.mjs —— 上下文预算闸（2026-12-14 硬/软分离版）
 *
 * 钉住：
 *   1) 场景路由（chat 不含 pm；game 不含 so）
 *   2) **工作记忆硬上限 4 条**（Cowan 2001），超了直接裁
 *   3) 语义事实是硬预算（不弹性）
 *   4) 人格/兴趣是软预算（可弹性 1.5 倍）
 *   5) 全局硬上限兜底，十个分区全开也不爆
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const cb = await import('file:///' + path.join(REPO, 'memory-core', 'context-budget.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };

// 1) 路由
const base = [
  { region: 'sm', text: '事实：她喜欢紫色' },
  { region: 'pm', text: '技能：暂停里也能放人' },
  { region: 'so', text: '关系：朋友' },
  { region: 'em', text: '事件：今天吃了火锅' },
  { region: 'wm', text: '正在聊：电影' },
];
const chat = cb.planContext({ scene: 'chat', blocks: base });
ok(chat.regions.includes('so'), 'chat 激活社交');
ok(!chat.regions.includes('pm'), 'chat 不激活程序性记忆');
const game = cb.planContext({ scene: 'game', blocks: base });
ok(game.regions.includes('pm'), 'game 激活程序性记忆');
ok(!game.regions.includes('so'), 'game 不激活社交');

// 2) 工作记忆硬上限 4
const manyWm = Array.from({ length: 10 }, (_, i) => ({ region: 'wm', text: `工作记忆第 ${i} 条` }));
const wmOut = cb.planContext({ scene: 'chat', blocks: manyWm });
const wmCount = (wmOut.text.match(/工作记忆第/g) ?? []).length;
ok(wmCount <= cb.WM_HARD_ITEMS, `工作记忆硬上限：${wmCount} ≤ ${cb.WM_HARD_ITEMS}`);
ok(wmOut.warnings.some((w) => w.includes('硬上限')), '裁工作记忆有告警');

// 3) 语义事实硬预算（不弹性）
const longFact = cb.planContext({ scene: 'chat', blocks: [{ region: 'sm', text: '事'.repeat(400) }] });
ok(longFact.chars <= cb.SEMANTIC_HARD_CHARS + 40, `语义事实被裁到硬预算内（${longFact.chars}）`);
ok(longFact.warnings.some((w) => w.includes('硬预算')), '硬预算有告警');

// 4) 人格/兴趣软预算（可弹性）
const hobby = cb.planContext({ scene: 'chat', blocks: [{ region: 'persona', soft: true, text: '爱好'.repeat(80) }] });
ok(hobby.chars > 0, '软数据能进来');
ok(hobby.chars <= Math.round(cb.SOFT_CHARS * cb.SOFT_STRETCH) + 40, '软数据不超过 1.5 倍弹性');

// 5) 全开不爆
const many = [];
for (let i = 0; i < 10; i += 1) {
  for (const r of ['wm', 'em', 'sm', 'pm', 'so', 'persona']) many.push({ region: r, text: 'x'.repeat(120), soft: r === 'persona' });
}
const big = cb.planContext({ scene: 'chat', blocks: many });
ok(big.chars <= cb.GLOBAL_HARD, `全开 ${big.chars} ≤ 全局硬上限 ${cb.GLOBAL_HARD}`);

console.log(`\n上下文预算闸（硬/软分离）：${pass} 项通过`);
