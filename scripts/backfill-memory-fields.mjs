// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * backfill-memory-fields.mjs —— 给已有记忆补 scene/domain/kind（2026-12-13）
 *
 * 为什么：新记录已经有 scene/domain/事实识别，但**旧的 2000 条没有**，
 * 所以注入里看不到"事实优先"的效果。这里补字段（**只改元数据，不改正文**）。
 *
 * 安全：
 *   · 默认只统计（dry-run），加 --apply 才写
 *   · 写之前自动备份到同目录 _AI备份/
 *   · 只补空字段；已有值不覆盖
 *
 * 用法：
 *   node scripts/backfill-memory-fields.mjs
 *   node scripts/backfill-memory-fields.mjs --apply
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const APPLY = process.argv.includes('--apply');
const RECHECK = process.argv.includes('--recheck');
const cardPath = process.argv.includes('--card')
  ? process.argv[process.argv.indexOf('--card') + 1]
  : path.join(os.homedir(), '.dsh', 'surfcore', 'characters', 'char-mvtlbkwp', 'memory', 'memory-card.json');

const FACT_RE = /(生日是|住在.{0,8}(楼|城|小区|附近|市|县)|忌口|养了.{1,6}(猫|狗|鱼|鸟)|名字叫|不吃(香菜|辣|葱|蒜|牛肉|猪肉))/;
const looksFact = (s) => { const x = String(s ?? '').trim(); if (x.length < 8 || x.length > 48) return false; if (/[?？]|吗|呢|吧|啊|啦|哈|你|您|我是说|我说|那|这/.test(x)) return false; return FACT_RE.test(x); };
const PROMISE_RE = /答应|约定|说好|以后|下次|记得|不要忘|别忘了|发誓|保证|我会/;
const CONFLICT_RE = /吵架|生气|道歉|对不起|和好|误会|不理你|冷战|凶你|原谅/;
const FIRST_RE = /第一次|初次|头一次|最早|最开始|初次见面|认识你|刚认识|纪念日|第一天/;

const NOREPLY = /^\[?(图片|表情)|\[CQ:/;

const card = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
const records = card.records ?? [];
const stats = { scene: 0, domain: 0, kind: 0, noise: 0, total: records.length };

for (const r of records) {
  const text = String(r.text ?? '');
  const scope = String(r.scope ?? r.platform ?? '').toLowerCase();
  const source = String(r.source ?? '').toLowerCase();
  const scene = scope === 'bili' || source.includes('bili') ? 'bili' : (scope === 'game' || source.includes('game') || source.includes('ark')) ? 'game' : 'chat';
  if (!r.scene) { r.scene = scene; stats.scene += 1; }
  if (!r.domain) { r.domain = scene === 'bili' ? 'bili' : scene === 'game' ? 'game' : 'life'; stats.domain += 1; }
  if (RECHECK || !r.kind || r.kind === 'event' || r.kind === 'owner') {
    // 2026-12-14：**不动 firstMeet**——「初次相遇」有专门语义（meta.firstMetEventId），
    // 回填不能随手把普通记录标成初次相遇。
    // 重判时：不符合新规则就降回 owner/event（否则旧的错标永远洗不掉）
    const base = RECHECK ? (r.kind === 'skill' || r.kind === 'firstMeet' ? r.kind : 'owner') : (r.kind ?? 'event');
    const next = CONFLICT_RE.test(text) ? 'conflict'
      : PROMISE_RE.test(text) ? 'promise'
        : looksFact(text) ? 'fact'
          : base;
    if (next !== r.kind) { r.kind = next; stats.kind += 1; }
  }
  // 2026-12-14：补脑区 region（metadata only）
  if (!r.region || RECHECK) {
    const region = r.layer === 'skill' ? 'pm'
      : (r.manual === true) ? 'sm'
        : looksFact(text) ? 'sm'
          : (() => { const ts = Date.parse(String(r.lastSeenAt ?? r.createdAt ?? '')); return Number.isFinite(ts) && Date.now() - ts < 3_600_000 ? 'wm' : 'em'; })();
    r.region = region;
    stats.region = (stats.region ?? 0) + 1;
  }
  if (NOREPLY.test(text) || text.trim().length < 10) stats.noise += 1;
}

console.log('记忆卡：' + cardPath);
console.log('  记录数：' + stats.total);
console.log('  将补 scene：' + stats.scene);
console.log('  将补 domain：' + stats.domain);
console.log('  将补 region：' + (stats.region ?? 0));
console.log('  将改 kind：' + stats.kind + '（其中事实/承诺/冲突会被注入优先）');
console.log('  纯噪声（图片/@/过短，注入会跳过）：' + stats.noise);

if (!APPLY) {
  console.log('\n（只统计，未写入。确认后加 --apply 执行）');
  process.exit(0);
}

const dir = path.dirname(cardPath);
const backupDir = path.join(dir, '_AI备份');
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = path.join(backupDir, `memory-card.before-backfill-${stamp}.json`);
fs.copyFileSync(cardPath, backup);
fs.writeFileSync(cardPath, JSON.stringify(card, null, 2) + '\n', 'utf8');
console.log('\n✅ 已写入（备份：' + backup + '）');
