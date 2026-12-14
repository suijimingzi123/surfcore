// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * token-watch.mjs —— token 暴涨监控（2026-12-14，主人要求）
 *
 *   node scripts/token-watch.mjs            # 看今天/近 7 天，发现异常告警
 *   node scripts/token-watch.mjs --days 14  # 看更久
 *   node scripts/token-watch.mjs --strict   # 异常时退出码 1（给定时任务用）
 *
 * 数据源：state/token-usage.jsonl（DSH tokenUsage 投影，桥接落盘）。
 * 判据（软限制）：
 *   · 今天 > 近 7 天日均 × 3   → 暴涨
 *   · 今天 > 近 7 天最大值 × 1.8 → 暴涨
 *   · 单个会话占今天 > 70%     → 单会话失控
 * 只读、不联网、不改任何东西。
 */

import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FILE = process.env.TOKEN_USAGE_FILE || path.join(REPO, 'state', 'token-usage.jsonl');
const argv = process.argv.slice(2);
const DAYS = Number((argv.find((a) => a.startsWith('--days=')) || '').split('=')[1] || 7) || 7;
const STRICT = argv.includes('--strict');

function dayKey(t) {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function readRecords() {
  if (!fs.existsSync(FILE)) return [];
  const out = [];
  for (const line of fs.readFileSync(FILE, 'utf8').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      const j = JSON.parse(s);
      if (j && j.t && j.b) out.push(j);
    } catch {}
  }
  return out;
}

const records = readRecords();
if (!records.length) {
  console.log('没有用量记录（' + FILE + '）');
  process.exit(0);
}

// 按天汇总（token = cacheMiss + cacheHit + cacheWrite + output + reasoning 的口径与 bill 一致：只算 miss+output）
const byDay = new Map();
const bySessionToday = new Map();
const today = dayKey(Date.now());
for (const r of records) {
  const day = dayKey(r.t);
  const b = r.b || {};
  const tokens = Number(b.cacheMiss || 0) + Number(b.output || 0) + Number(b.reasoning || 0);
  const cur = byDay.get(day) || { tokens: 0, cost: 0, calls: 0 };
  cur.tokens += tokens;
  cur.cost += Number(r.cost || 0);
  cur.calls += 1;
  byDay.set(day, cur);
  if (day === today) {
    const sid = String(r.sid || '?');
    bySessionToday.set(sid, (bySessionToday.get(sid) || 0) + tokens);
  }
}

const days = [...byDay.keys()].sort().slice(-Math.max(2, DAYS));
const rows = days.map((d) => ({ day: d, ...byDay.get(d) }));
const todayRow = byDay.get(today) || { tokens: 0, cost: 0, calls: 0 };
const prev = rows.filter((r) => r.day !== today);
const avg = prev.length ? Math.round(prev.reduce((s, r) => s + r.tokens, 0) / prev.length) : 0;
const max = prev.length ? Math.max(...prev.map((r) => r.tokens)) : 0;

console.log('近 ' + days.length + ' 天 token（只算 cacheMiss+output+reasoning）：');
for (const r of rows) {
  console.log('  ' + r.day + '  ' + String(r.tokens).padStart(10) + '  ¥' + r.cost.toFixed(2) + '  ' + r.calls + ' 次');
}
console.log('今天：' + todayRow.tokens + ' tokens，¥' + todayRow.cost.toFixed(2) + '，' + todayRow.calls + ' 次');
console.log('近 7 天日均：' + avg + '，最高：' + max);

const warnings = [];
if (avg > 0 && todayRow.tokens > avg * 3) warnings.push('今天 > 日均 ×3（' + todayRow.tokens + ' vs ' + avg + '）');
if (max > 0 && todayRow.tokens > max * 1.8) warnings.push('今天 > 历史最高 ×1.8（' + todayRow.tokens + ' vs ' + max + '）');

const sessions = [...bySessionToday.entries()].sort((a, b) => b[1] - a[1]);
if (sessions.length && todayRow.tokens > 0) {
  const [topSid, topTokens] = sessions[0];
  const ratio = topTokens / todayRow.tokens;
  if (ratio > 0.7 && todayRow.tokens > 200000) {
    warnings.push('单会话占今天 ' + Math.round(ratio * 100) + '%：' + topSid + '（' + topTokens + '）');
  }
  console.log('今天最费：' + topSid + '  ' + topTokens + ' tokens');
}

if (warnings.length) {
  console.log('');
  for (const w of warnings) console.log('⚠️  ' + w);
  console.log('建议：看一下这个会话在干什么；必要时把档位切到「省」。');
  if (STRICT) process.exit(1);
} else {
  console.log('✅ 没有暴涨迹象');
}
process.exit(0);
