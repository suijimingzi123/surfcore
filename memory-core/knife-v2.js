// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * knife-v2.js —— 刀的「管理面」（2026-12-14，P3）
 *
 * 之前刀只会「整理」（去重/休眠/抽样）。主人要求它能当管理员：
 *   · 回滚    ：改动前后能退回去（快照）
 *   · 预算    ：按档位算用量，超了只告警/建议，绝不静默删
 *   · 开关    ：各能力可单独关，关掉不影响别的
 *   · 缩放    ：按档位给预算，不改规则
 *   · 自检    ：结构、重复 id、分区分布、容量，出问题给可读结论
 *
 * 纯函数，不读盘、不联网；落盘由调用方做。
 */

import { TIERS, DEFAULT_TIER } from './tiers.js';
import { renderLayeredPrompt } from './memory-prompt-layered.js';

export const KNIFE_V2_VERSION = 1;

/** 快照：给当前卡拍一张（可回滚的最小信息）。 */
export function snapshotCard(card, { now = Date.now(), label = '' } = {}) {
  const records = Array.isArray(card?.records) ? card.records : [];
  return {
    version: KNIFE_V2_VERSION,
    label: String(label || ''),
    at: new Date(now).toISOString(),
    count: records.length,
    // 只存 id + 文本 + 关键字段的浅拷贝，别把整个对象塞进去（体积）
    records: records.map((r) => ({
      id: r.id,
      text: r.text,
      kind: r.kind,
      region: r.region,
      layer: r.layer,
      manual: r.manual === true,
      importance: Number(r.importance) || 0,
      createdAt: r.createdAt,
      lastSeenAt: r.lastSeenAt,
      hits: Array.isArray(r.hits) ? r.hits.slice(-20) : [],
    })),
  };
}

/** 回滚：用快照的记录替换当前记录（不动配置/库）。 */
export function rollbackCard(card, snapshot) {
  if (!snapshot || !Array.isArray(snapshot.records)) {
    return { ok: false, code: 'snapshot.invalid', error: '快照无效', hint: '重新拍一张快照再回滚' };
  }
  const next = { ...(card || {}), records: snapshot.records.map((r) => ({ ...r })) };
  return { ok: true, card: next, restored: next.records.length, at: snapshot.at };
}

/** 预算：按档位算用量。只报告，不删任何东西。 */
export function budgetReport(card, { tier = DEFAULT_TIER, now = Date.now() } = {}) {
  const t = TIERS[tier] || TIERS[DEFAULT_TIER];
  const records = Array.isArray(card?.records) ? card.records : [];
  const byRegion = { wm: 0, em: 0, sm: 0, pm: 0, so: 0 };
  let chars = 0;
  let skills = 0;
  for (const r of records) {
    const body = String(r?.text ?? '');
    chars += body.length;
    if (r?.region && byRegion[r.region] != null) byRegion[r.region] += 1;
    if (r?.layer === 'skill') skills += 1;
  }
  // 预算说的是**注入长度**，不是存储条数（存储多少条都行，注入才花钱）
  let injectChars = 0;
  try {
    injectChars = renderLayeredPrompt(card, { now, scene: 'chat', limits: { maxChars: t.budgets.global } }).text.length;
  } catch (e) { /* 渲染失败不影响报告 */ }
  const soft = Math.round(t.budgets.global * 1.5);
  const over = injectChars > soft ? [{ key: 'inject', limit: soft, used: injectChars }] : [];
  return {
    tier: t.id,
    label: t.label,
    count: records.length,
    chars,
    injectChars,
    injectSoftCap: Math.round(t.budgets.global * 1.5),
    charsPerRecord: records.length ? Math.round(chars / records.length) : 0,
    byRegion,
    skills,
    budgets: t.budgets,
    over,
    advice: over.length
      ? '超预算：建议先跑去重/归档（不会自动删）'
      : '在预算内',
  };
}

/** 开关：把任意配置归一成固定形状，缺省全开。 */
export const FEATURE_SWITCHES = Object.freeze([
  'memory', 'inject', 'knife', 'archive', 'channel', 'relationship', 'bili', 'voice',
]);

export function normalizeSwitches(input = {}) {
  const out = {};
  for (const key of FEATURE_SWITCHES) {
    out[key] = input?.[key] !== false;
  }
  return out;
}

/** 自检：结构/重复/分布/容量。返回可读问题列表。 */
export function selfCheck(card) {
  const issues = [];
  const records = Array.isArray(card?.records) ? card.records : [];
  if (!Array.isArray(card?.records)) {
    issues.push({ code: 'card.records-missing', level: 'error', message: '卡里没有 records 数组' });
  }
  const ids = new Set();
  let dupIds = 0;
  let noText = 0;
  let noRegion = 0;
  const regions = { wm: 0, em: 0, sm: 0, pm: 0, so: 0, unknown: 0 };
  for (const r of records) {
    if (r?.id) {
      if (ids.has(r.id)) dupIds += 1;
      ids.add(r.id);
    }
    if (!String(r?.text ?? '').trim()) noText += 1;
    const region = regions[r?.region] == null ? 'unknown' : r.region;
    if (region === 'unknown') noRegion += 1;
    regions[region] += 1;
  }
  if (dupIds) issues.push({ code: 'records.duplicate-id', level: 'error', message: '重复 id ' + dupIds + ' 条' });
  if (noText) issues.push({ code: 'records.empty-text', level: 'warn', message: '空文本 ' + noText + ' 条' });
  if (noRegion) issues.push({ code: 'records.no-region', level: 'warn', message: '缺少分区 ' + noRegion + ' 条（可跑 backfill）' });
  if (regions.unknown > records.length * 0.5) {
    issues.push({ code: 'records.region-skew', level: 'warn', message: '过半记录没有有效分区' });
  }
  return {
    ok: issues.every((i) => i.level !== 'error'),
    count: records.length,
    regions,
    issues,
  };
}

/** 缩放：按档位返回预算；等价于 tiers，但给刀一个稳定入口。 */
export function scaleForTier(tier) {
  const t = TIERS[tier] || TIERS[DEFAULT_TIER];
  return { tier: t.id, label: t.label, budgets: { ...t.budgets }, ranges: { ...t.ranges } };
}

export function planSlim(card, { days = 30, minImportance = 20, now = Date.now() } = {}) {
  // 精简计划（纯函数）：只选「可以安全从卡里移走」的记录；原文档案只增不删。
  // 保护：pinned/anchor/manual/技能/情绪/失败/sm/pm/so，近 N 天的也不动。
  const cutoff = now - Number(days) * 86_400_000;
  const drop = [];
  const keep = [];
  for (const r of (Array.isArray(card?.records) ? card.records : [])) {
    const t = Date.parse(String(r?.lastSeenAt ?? r?.createdAt ?? '')) || 0;
    const protectedRec = r?.pinned || r?.anchor || r?.manual
      || r?.layer === 'skill' || r?.region === 'sm' || r?.region === 'pm' || r?.region === 'so'
      || /喜欢|想念|难过|委屈|哭|心疼|感动|害怕|孤单|抱歉|对不起|谢谢|永远|最爱/.test(String(r?.text ?? ''))
      || /失败|没过|卡住|崩了|打不过|放弃/.test(String(r?.text ?? ''));
    if (protectedRec) { keep.push(r); continue; }
    if (t && t < cutoff && (Number(r?.importance) || 0) < Number(minImportance)) drop.push(r);
    else keep.push(r);
  }
  return { drop, keep, days, minImportance, count: drop.length, remaining: keep.length };
}

/** 精简到 soft budget：先算，不写盘。返回建议移走的 id 列表。 */
export function slimToBudget(card, { maxRecords = 1500, now = Date.now() } = {}) {
  const records = Array.isArray(card?.records) ? card.records : [];
  const excess = records.length - Number(maxRecords);
  if (excess <= 0) return { drop: [], reason: 'within-limit', count: 0 };
  const plan = planSlim(card, { days: 14, minImportance: 40, now });
  const byAge = plan.drop.slice().sort((a, b) => (Date.parse(a.lastSeenAt || a.createdAt) || 0) - (Date.parse(b.lastSeenAt || b.createdAt) || 0));
  const drop = byAge.slice(0, excess);
  return { drop, reason: drop.length < excess ? 'protected-remain' : 'trimmed', count: drop.length };
}