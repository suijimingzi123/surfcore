// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * simulate-days.mjs —— 模拟几天的真实写入量（2026-12-13 压力测试）
 *
 * 目的：不是"跑一遍测试"，而是**连续多天**写记忆、跑维护、看注入，
 *       验证理论（分层注入稳定 / 去重有效 / 强度衰减合理 / 性能不退化）。
 *
 * 全程在临时目录里做，**不碰真实记忆卡**。
 *
 * 用法：
 *   node scripts/simulate-days.mjs            # 默认 7 天
 *   node scripts/simulate-days.mjs --days 30
 *   node scripts/simulate-days.mjs --qq 200 --bili 20
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const argOf = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? Number(args[i + 1]) : def; };
const DAYS = argOf('days', 7);
const QQ_PER_DAY = argOf('qq', 200);
const BILI_PER_DAY = argOf('bili', 20);

const mem = await import('file:///' + path.join(REPO, 'memory-core', 'index.js').replace(/\\/g, '/'));
const { renderLayeredPrompt, dedupeRecords, markDormant, strengthOf } = mem;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-sim-'));
console.log(`模拟 ${DAYS} 天，每天 QQ ${QQ_PER_DAY} 条 + B站 ${BILI_PER_DAY} 条，临时目录：${TMP}\n`);

const card = { version: 1, records: [] };
let now = Date.now() - DAYS * 86_400_000;

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const chatPool = [
  '今天群里有人问记忆系统到底怎么做的，我解释了半天',
  '刚刚那个 bug 是路径写死了，改成相对路径就好了',
  '她说明天想去看电影，问我有没有推荐',
  '我妈打电话来问我吃饭了没有',
  '这局游戏又输了，队友太坑',
  '新版本好像快发了，得把文档补完',
  '有点累，想早点睡',
  '记得买牛奶',
];
const biliPool = [
  '看了个讲睡眠与记忆的视频，说深睡期会重放白天的事',
  '这个 UP 主讲的方舟机制挺清楚',
  '收藏了一个做饭教程',
];

const metrics = [];
for (let d = 1; d <= DAYS; d += 1) {
  const dayStart = now;
  const events = [];
  for (let i = 0; i < QQ_PER_DAY; i += 1) {
    const t = dayStart + Math.floor(Math.random() * 86_400_000 * 0.9);
    const text = pick(chatPool) + (Math.random() < 0.3 ? `（${i}）` : '');
    events.push({ text, t, source: 'qq', scene: 'chat' });
  }
  for (let i = 0; i < BILI_PER_DAY; i += 1) {
    const t = dayStart + Math.floor(Math.random() * 86_400_000 * 0.9);
    events.push({ text: pick(biliPool), t, source: 'bili', scene: 'bili' });
  }

  // 写：短消息丢弃（<12 字），同一条文本同一天只记一次
  const seen = new Set();
  for (const e of events) {
    if (e.text.trim().length < 12) continue;
    const key = e.text.slice(0, 30);
    if (seen.has(key)) continue;
    seen.add(key);
    card.records.push({
      id: `sim-${d}-${card.records.length}`,
      layer: 'episodic',
      kind: 'event',
      text: e.text,
      scene: e.scene,
      domain: e.source === 'bili' ? 'bili' : 'life',
      createdAt: new Date(e.t).toISOString(),
      lastSeenAt: new Date(e.t).toISOString(),
    });
  }

  // 每天维护：去重 + 夜刀标记
  const dedupe = dedupeRecords(card.records, { now: dayStart + 86_400_000 });
  const dormant = markDormant(card.records, { now: dayStart + 86_400_000 });
  for (const id of dedupe.removeIds) card.records = card.records.filter((r) => String(r.id) !== String(id));

  // 注入：分别看 chat / bili 两个场景
  now = dayStart + 86_400_000;
  const t0 = process.hrtime.bigint();
  const chat = renderLayeredPrompt(card, { now, scene: 'chat', limits: { maxChars: 400 } });
  const bili = renderLayeredPrompt(card, { now, scene: 'bili', limits: { maxChars: 400 } });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  metrics.push({
    day: d,
    records: card.records.length,
    dedupeRemoved: dedupe.removeIds.length,
    dormant: dormant.length,
    chatChars: chat.text.length,
    biliChars: bili.text.length,
    renderMs: Number(ms.toFixed(2)),
    cardKB: Number((JSON.stringify(card).length / 1024).toFixed(1)),
  });
}

console.log('day | 记录 | 当日去重 | dormant | chat字数 | bili字数 | 渲染ms | 卡KB');
for (const m of metrics) {
  console.log(`${String(m.day).padStart(3)} | ${String(m.records).padStart(4)} | ${String(m.dedupeRemoved).padStart(8)} | ${String(m.dormant).padStart(7)} | ${String(m.chatChars).padStart(8)} | ${String(m.biliChars).padStart(8)} | ${String(m.renderMs).padStart(6)} | ${m.cardKB}`);
}

const last = metrics[metrics.length - 1];
const first = metrics[0];
console.log('\n=== 理论对照 ===');
console.log(`分层注入上限 400 字：chat=${last.chatChars}，bili=${last.biliChars} → ${last.chatChars <= 400 && last.biliChars <= 400 ? '✅ 稳定不爆' : '❌ 超限'}`);
console.log(`渲染耗时：首日 ${first.renderMs}ms → 末日 ${last.renderMs}ms → ${last.renderMs < 500 ? '✅ 可接受' : '⚠️ 偏慢'}`);
console.log(`记录增长：${first.records} → ${last.records} 条（每日去重累计 ${metrics.reduce((a, b) => a + b.dedupeRemoved, 0)} 条）`);
console.log(`卡体积：${last.cardKB} KB（每天约 +${((last.cardKB - first.cardKB) / DAYS).toFixed(1)} KB）`);
console.log(`dormant：${last.dormant} 条（只标记，不删除）`);

// 清理
fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n临时目录已清理（真实记忆卡未被触碰）');
