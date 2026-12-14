// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * eval-memory.mjs —— 迷你记忆评测（2026-12-13）
 *
 * 口径（对齐业界 LoCoMo / LongMemEval 的两段式思路）：
 *   A. 短期注入：只该覆盖 recentDays（默认 7 天）内的事实
 *   B. 长期检索：更老的事实靠关键字从 full.jsonl 召回
 *
 * 事实文本与查询词成对写死，避免"关键词不在正文里"造成假失败。
 * 全程临时目录，不碰真实数据。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mem = await import('file:///' + path.join(REPO, 'memory-core', 'index.js').replace(/\\/g, '/'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-eval-'));
const NOW = Date.now();
const DAY = 86_400_000;

// [查询词, 正文, 天前]
const FACTS = [
  ['豆豆', '她养了一只猫，名字叫豆豆，已经三岁了', 29],
  ['12 月 3 日', '她的生日是 12 月 3 日，喜欢安静地过', 21],
  ['乳糖不耐受', '她喝牛奶会不舒服，乳糖不耐受', 11],
  ['紫色', '她最喜欢的颜色是紫色，衣服也常买紫色', 5],
  ['靠后的座位', '她一般周五晚上去看电影，习惯买靠后的座位', 6],
  ['三楼', '她家住在三楼，没有电梯', 3],
  ['屏幕碎了', '她手机屏幕碎了还没换，说能用就行', 2],
  ['怕打雷', '她怕打雷，下雨天会早点睡', 4],
  ['旧编辑器', '她写东西用的是一个很旧的编辑器', 1],
  ['不要香菜', '她不吃香菜，点外卖会备注不要', 0.5],
];
const chatter = ['群里有人问今天吃什么，讨论了半天', '这局游戏又输了，队友太坑', '今天天气不错，出去走了走'];

const card = { version: 1, records: [] };
for (let d = 0; d < 30; d += 1) {
  for (let i = 0; i < 20; i += 1) {
    card.records.push({ id: `c-${d}-${i}`, layer: 'episodic', kind: 'event', text: chatter[i % chatter.length], scene: 'chat', createdAt: new Date(NOW - (30 - d) * DAY).toISOString() });
  }
}
for (const [key, text, daysAgo] of FACTS) {
  card.records.push({ id: `f-${key}`, layer: 'episodic', kind: 'fact', text, scene: 'chat', tags: [key], createdAt: new Date(NOW - daysAgo * DAY).toISOString() });
}

// A. 短期注入（最近 7 天内的事实）
const injected = mem.renderLayeredPrompt(card, { now: NOW, scene: 'chat', limits: { maxChars: 400 } }).text;
const recentFacts = FACTS.filter(([, , d]) => d <= 7);
const recentIn = recentFacts.filter(([, text]) => injected.includes(text)).length;
const oldFacts = FACTS.filter(([, , d]) => d > 7);
const oldIn = oldFacts.filter(([, text]) => injected.includes(text)).length;
console.log('=== A. 短期注入（工作记忆）===');
console.log(`  注入字数：${injected.length}（上限 400）`);
console.log(`  7 天内事实：${recentIn}/${recentFacts.length} 进入注入`);
console.log(`  7 天前事实：${oldIn}/${oldFacts.length} 进入注入（应为 0，靠检索）`);

// B. 长期检索
const fullJsonl = path.join(TMP, 'memory-card-full.jsonl');
fs.writeFileSync(fullJsonl, card.records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
let hit = 0;
const misses = [];
for (const [key, text] of FACTS) {
  const got = mem.recallFullMemory({ fullJsonl }, key, { limit: 5 });
  if (got.some((r) => String(r.text).includes(text))) hit += 1;
  else misses.push(key);
}
console.log('\n=== B. 长期检索（全文卡，600 条闲聊 + 10 条事实）===');
console.log(`  recall@5：${hit}/${FACTS.length}（${Math.round((hit / FACTS.length) * 100)}%）`);
if (misses.length) console.log('  未命中：' + misses.join('、'));

console.log('\n=== 结论 ===');
console.log(`  工作记忆：${recentIn}/${recentFacts.length}（最近 7 天，容量 4 条）`);
console.log(`  长期检索：${hit}/${FACTS.length}`);
console.log(`  合计覆盖：${recentIn + hit}/${FACTS.length}（两段式设计，不是靠一次全背）`);

fs.rmSync(TMP, { recursive: true, force: true });
