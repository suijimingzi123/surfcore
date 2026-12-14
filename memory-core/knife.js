// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * memory/knife.js —— 刀的五个独立步骤（2026-12-13）
 *
 * 为什么要拆：设计文档 §20.9.1 早就写了"刀要能单独调用每一步"，
 * 但 `scripts/night-knife.mjs` 一直是个写死顺序的整体脚本。
 * 白天要用的地方（注入前裁剪、收尾总结、失败复盘）没法只借其中的一步。
 *
 * 五步（全部是"选哪条"，没有一步"写一句"）：
 *   dedupeRecords   去重（保留最早原文，hits 相加，不改文本）
 *   markDormant     打 dormant 标记（不删、不降层）
 *   pickReplay      抽一段连续记录（模拟序列重放，原句照抄）
 *   pickRehearsal   抽失败/卡住的原句（清单，不是演练）
 *   （库同步在 scripts/night-knife.mjs 里，因为它要落盘，不属于纯计算）
 *
 * 分域规则（依据睡眠研究的分工证据，见设计文档 §20.10）：
 *   · 技能（layer=skill）  ：只去重，永不剪枝
 *   · 情绪（tags 含 emotion）：不删、不剪枝
 *   · 失败（文本命中失败词）：只标 rehearsal，不剪枝
 *   · 陈述（其余）        ：可去重、可剪枝、可抽样
 */

export const DAY_MS = 86_400_000;

export const DEFAULT_RULES = Object.freeze({
  protectSkill: true,
  protectEmotion: true,
  protectFailure: true,
  protectDays: 3,        // 近 N 天不碰
  dormantDays: 30,       // N 天没被引用 → 打 dormant
  similarity: 0.9,       // 去重阈值
  replayMin: 5,
  replayMax: 10,
  rehearsalMax: 20,
});

const FAIL_RE = /失败|没过|漏|卡住|卡在|崩了|打不过|放弃|白给|不行/;

export const hitsOf = (r) => (Array.isArray(r?.hits) ? r.hits : []);

export function lastSeenOf(record) {
  const ts = hitsOf(record).map((t) => Date.parse(t)).filter((t) => Number.isFinite(t));
  const created = Date.parse(record?.createdAt ?? '');
  return Math.max(...ts, Number.isFinite(created) ? created : 0, 0);
}

export const isSkill = (r) => r?.layer === 'skill';
export const isEmotion = (r) => {
  const tags = Array.isArray(r?.tags) ? r.tags.map((x) => String(x).toLowerCase()) : [];
  return tags.includes('emotion') || tags.includes('情绪');
};
export const isFailure = (r) => FAIL_RE.test(String(r?.text ?? ''));

/** 受保护：pinned / anchor / identity / 近 N 天。永不处理。 */
export function isProtected(record, now = Date.now(), rules = DEFAULT_RULES) {
  if (!record) return true;
  if (record.pinned || record.anchor) return true;
  if (record.layer === 'identity') return true;
  const days = Number(rules.protectDays ?? DEFAULT_RULES.protectDays);
  if (lastSeenOf(record) > now - days * DAY_MS) return true;
  return false;
}

/** 归一化 + 二元组相似度（纯规则，不用模型）。 */
export function normText(s) {
  return String(s ?? '').replace(/\s+/g, '').replace(/[，。！？、；：""''（）()【】[\]…—]/g, '').toLowerCase();
}
function bigrams(s) {
  const m = new Map();
  for (let i = 0; i < s.length - 1; i += 1) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}
export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  let union = 0;
  for (const [g, n] of A) { union += n; inter += Math.min(n, B.get(g) ?? 0); }
  for (const [g, n] of B) if (!A.has(g)) union += n;
  return union ? inter / union : 0;
}

/**
 * 去重：文本几乎相同的记录合并。
 * 保留**最早那条**的原文（一个字都不改），把其他条的 hits 并进来。
 *
 * @returns {{ groups: number, removeIds: string[], hitMoves: Array<{keeperId:string, addHits:string[], removed:number}> }}
 */
export function dedupeRecords(records, { now = Date.now(), rules = DEFAULT_RULES } = {}) {
  const list = Array.isArray(records) ? records : [];
  const r = { ...DEFAULT_RULES, ...rules };
  const byText = new Map();
  for (const rec of list) {
    const key = normText(rec?.text).slice(0, 120);
    if (!key) continue;
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(rec);
  }
  const groups = [...byText.values()].filter((g) => g.length > 1);
  const removeIds = [];
  const hitMoves = [];
  for (const group of groups) {
    const sorted = group.slice().sort((a, b) => (Date.parse(a.createdAt ?? 0) || 0) - (Date.parse(b.createdAt ?? 0) || 0));
    const keeper = sorted[0];
    if (isProtected(keeper, now, r)) continue;
    for (const other of sorted.slice(1)) {
      if (isProtected(other, now, r)) continue;
      // 领域保护：技能/情绪只允许"完全相同的文本"被合并过；这里已经是同文本组，
      // 但为安全起见，技能与情绪不做跨条合并（保留它们各自的 hits）。
      if ((r.protectSkill && isSkill(other)) || (r.protectEmotion && isEmotion(other))) continue;
      removeIds.push(other.id);
      hitMoves.push({ keeperId: keeper.id, addHits: hitsOf(other), removed: 1 });
    }
  }
  return { groups: groups.length, removeIds, hitMoves };
}

/**
 * 剪枝：超过 N 天且从未被引用的记录 → 打 dormant 标记（**不删、不降层**）。
 * 技能 / 情绪 / 失败 一律跳过。
 */
export function markDormant(records, { now = Date.now(), rules = DEFAULT_RULES, skipIds = [] } = {}) {
  const list = Array.isArray(records) ? records : [];
  const r = { ...DEFAULT_RULES, ...rules };
  const skip = new Set(skipIds);
  const out = [];
  for (const rec of list) {
    if (!rec?.id || skip.has(rec.id)) continue;
    if (isProtected(rec, now, r)) continue;
    if (r.protectSkill && isSkill(rec)) continue;
    if (r.protectEmotion && isEmotion(rec)) continue;
    if (r.protectFailure && isFailure(rec)) continue;
    // 2026-12-14：语义记忆(sm)/承诺(pm) 是长期事实，不该进休眠
    if (rec.region === 'sm' || rec.region === 'pm') continue;
    const seen = lastSeenOf(rec);
    if (!seen || seen >= now - Number(r.dormantDays) * DAY_MS) continue;
    if (hitsOf(rec).length > 0) continue;
    out.push(rec.id);
  }
  return out;
}

/**
 * 重放：按时间排序后取**连续的**一段（睡眠里的 replay 是序列，不是随机散点）。
 * 原句照抄，不改写。
 */
export function pickReplay(records, { now = Date.now(), rules = DEFAULT_RULES, since = null } = {}) {
  const r = { ...DEFAULT_RULES, ...rules };
  const from = Number.isFinite(Number(since)) ? Number(since) : (() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  })();
  const pool = (Array.isArray(records) ? records : [])
    .filter((rec) => lastSeenOf(rec) >= from && String(rec?.text ?? '').trim().length >= 12)
    .sort((a, b) => lastSeenOf(a) - lastSeenOf(b));
  if (!pool.length) return [];
  const want = Math.min(r.replayMax, Math.max(r.replayMin, Math.ceil(pool.length * 0.1)));
  const span = Math.min(want, pool.length);
  const start = Math.max(0, pool.length - span);
  return pool.slice(start, start + span);
}

/** 排练清单：失败/卡住的原句（这是清单，不是模拟演练）。 */
export function pickRehearsal(records, { rules = DEFAULT_RULES } = {}) {
  const r = { ...DEFAULT_RULES, ...rules };
  return (Array.isArray(records) ? records : [])
    .filter((rec) => isFailure(rec) && String(rec?.text ?? '').trim().length >= 12)
    .sort((a, b) => lastSeenOf(b) - lastSeenOf(a))
    .slice(0, Number(r.rehearsalMax));
}
