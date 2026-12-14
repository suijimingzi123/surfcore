// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * memory/strength.js —— 记忆强度模型（2026-12-13 从 memory-card.js 拆出）
 *
 * 为什么要拆：设计文档 §22.1 规定"新代码一律单独成文件，不再往 memory-card.js 里加"。
 * 强度模型（hits/衰减/晋级/退役）是我后加的，113 KB 那个大文件不该再长。
 *
 * 行为**完全不变**：memory-card.js 只是 import 回来再 re-export，所有调用方无需改动。
 *
 * 依据（见设计文档 §12）：
 *   · 幂律遗忘，指数 a≈0.523（PLOS ONE 2015 复现艾宾浩斯，R²=98.8%）
 *   · 双幂：1 天内衰减快、之后变缓
 *   · 晋级后 d 变小（技能几乎不掉）；退役默认关闭（阈值无原文支撑）
 */
const DAY_MS = 86_400_000;

const asArray = (v) => (Array.isArray(v) ? v : []);
const iso = (ms) => new Date(Number(ms) || Date.now()).toISOString();
const timeOf = (value, fallback = 0) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const t = Date.parse(String(value ?? ''));
  return Number.isFinite(t) ? t : fallback;
};
const clampInt = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};
const numOr = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};
const short = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length <= n ? t : t.slice(0, n);
};
const hash = (s, n = 12) => {
  let h = 0x811c9dc5;
  const str = String(s ?? '');
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0').slice(0, n);
};

export const PROMOTE_THRESHOLD = 0.7;      // 晋级阈值（S，天为单位）
export const PROMOTE_MIN_HITS = 3;         // 至少被用到几次才可能晋级
export const RETIRE_AFTER_DAYS = 90;       // 晋级后多久没用 → 考虑退役
export const RETIRE_THRESHOLD = 0.2;       // 退役的强度下限
export const HITS_MAX_PER_RECORD = 50;     // 每条记录最多存多少个 hit 时间点
export const SKILL_MAX_RECORDS = 400;      // 熟练层软上限（超出后按强度淘汰，不会硬删）
export const DOUBLE_POWER_AFTER_DAYS = 1;  // 双幂函数的转折点：超过 1 天后衰减变缓
export const LATE_DECAY_FACTOR = 0.5;      // 转折后的指数系数（d * 0.5）

export const LAYER_D = Object.freeze({ identity: 0, skill: 0.15, recent: 0.5 });
/** 晋级/退役的默认阈值见文件上方常量；配置里可覆盖（memoryCard.promoteThreshold 等）。 */

/** 取一条记录的有效 hit 时间戳；老记录没有 hits 时用 createdAt/lastSeenAt 播种。 */
export function hitsOf(record) {
  const hits = asArray(record?.hits).map((t) => timeOf(t, 0)).filter((t) => t > 0);
  if (hits.length) return hits;
  return [timeOf(record?.createdAt, 0), timeOf(record?.lastSeenAt, 0)].filter((t) => t > 0);
}

/** 该记录使用的衰减指数：显式 d 优先，否则按 layer 取默认。
 *  数据可能被手工改坏（d=999 之类），这里夹到 [0, 2]，避免脏数据把强度算穿。 */
export function decayIndexOf(record) {
  const raw = record?.d;
  // 注意：Number(null) === 0，会被误判成「d=0 = 永不衰减」，必须先排除 null/undefined/空串。
  if (raw !== null && raw !== undefined && raw !== '') {
    const explicit = Number(raw);
    if (Number.isFinite(explicit) && explicit >= 0) return Math.min(2, explicit);
  }
// 2026-12-14：脑区级衰减——语义/程序性记忆**不随时间衰减**（人不会忘掉自己名字）
  const region = String(record?.region ?? '');
  if (region === 'sm' || region === 'pm') return 0;
  return LAYER_D[record?.layer] ?? LAYER_D.recent;
}

/**
 * 强度 S = ln( Σ 贡献 )，单位是**天**。
 *
 * 贡献按「双幂函数」算（PLOS ONE 2015 复现艾宾浩斯：单幂 a≈0.523 拟合 R²=98.8%，
 * 但加入「1 天转折」的双幂函数更贴合原始数据）：
 *     age ≤ 1 天 → age^(-d)
 *     age > 1 天 → age^(-d*lateFactor)      ← 过了 1 天后明显变缓
 * 在 age=1 处两边都等于 1，所以曲线**连续**，不会跳变。
 *
 * identity 层（d=0）返回 Infinity 表示永不衰减。
 */
export function strengthOf(record, now = Date.now(), opts = null) {
  const d = decayIndexOf(record);
  if (d <= 0) return Infinity;
  const hits = hitsOf(record);
  if (!hits.length) return 0;
  const cfg = opts && typeof opts === 'object' ? opts : null;
  const pivot = numOr(cfg?.doublePowerAfterDays, DOUBLE_POWER_AFTER_DAYS, 0.25, 30);
  const lateFactor = numOr(cfg?.lateDecayFactor, LATE_DECAY_FACTOR, 0.1, 1);
  let sum = 0;
  for (const t of hits) {
    // 未来时间戳（时钟回拨 / 脏数据）不能当成"刚发生"来加成：容忍 1 小时时钟偏差，超出就跳过。
    if (t > now + 3_600_000) continue;
    const days = Math.max(0.05, (now - t) / 86_400_000);   // 下限 0.05 天≈72 分钟，避免刚记下就爆表
    const exp = days <= pivot ? d : d * lateFactor;
    sum += days ** -exp;
  }
  return sum > 0 ? Math.log(sum) : 0;
}

/** 记一次「用到」：往 hits 里追加时间点（去重、最多 50 个），同时刷新 lastSeenAt。 */
export function touchMemory(record, now = Date.now()) {
  if (!record) return false;
  const at = iso(now);
  const hits = asArray(record.hits).map(String).filter(Boolean);
  if (hits[hits.length - 1] === at) return false;
  record.hits = [...hits, at].slice(-50);
  record.lastSeenAt = at;
  record.recallCount = clampInt(Number(record.recallCount) + 1, 0, 0, 999);
  return true;
}

/**
 * 把"种子技能"（state/skills.json）同步进记忆卡（2026-12-12）。
 *
 * 为什么需要：种子技能原本只是渲染时临时传进去的列表，不在卡里 →
 * 命中时记 hits 记不到任何记录（`touchMatchedSkills` 找不到 id），
 * 于是"学习→加强"这条链永远走不通。
 *
 * 同步规则：按 id 对齐；已存在只更新文字/标签（保留 hits 与 layer），
 * 新的直接以 skill 层插入。返回新增条数。
 */
export function upsertSkillSeeds(card, seeds, now = Date.now()) {
  const list = asArray(seeds).filter((s) => s && (s.id || s.title || s.text));
  if (!list.length) return 0;
  if (!Array.isArray(card?.records)) card.records = [];
  let added = 0;
  for (const seed of list) {
    const id = String(seed.id || `skill_${hash(`${seed.title ?? ''}|${seed.text ?? ''}`)}`);
    const existing = card.records.find((r) => String(r?.id) === id);
    const title = short(String(seed.title ?? ''), 80);
    const text = String(seed.text ?? '').slice(0, 1200);
    const tags = asArray(seed.tags).map(String).slice(0, 12);
    if (existing) {
      if (existing.title !== title) existing.title = title;
      if (existing.text !== text) existing.text = text;
      if (tags.length) existing.tags = tags;
      if (existing.layer !== 'skill') existing.layer = 'skill';
      if (!Number.isFinite(Number(existing.d))) existing.d = LAYER_D.skill;
      continue;
    }
    card.records.push({
      id,
      source: 'seed',
      sourceId: String(seed.id ?? ''),
      platform: 'shared',
      scope: 'shared',
      kind: 'skill',
      title,
      text,
      detail: '',
      tags,
      importance: 60,
      importanceReasons: ['技能种子'],
      emotional: 0,
      pinned: false,
      anchor: false,
      clarity: 'clear',
      createdAt: iso(now),
      lastSeenAt: iso(now),
      decaySteps: 0,
      recallCount: 0,
      layer: 'skill',
      hits: [],
      d: LAYER_D.skill,
      speaker: '',
      groupId: '',
      groupName: '',
      private: false,
      manual: true,
      sensitive: false,
      fullArchivedAt: '',
      botReply: '',
      isSelf: false,
      conversationKey: '',
      mergedFrom: [],
    });
    added += 1;
  }
  return added;
}

/**
 * 给"这次真的被用到"的技能记一次 hit（P3 接线，2026-12-12）。
 *
 * 来源：分层注入时**命中并展开**的技能 = 这次场景确实用得上它。
 * 去重：同一条在 minGapMs（默认 6 小时）内只记一次 —— 否则维护每 10 分钟跑一次，
 *       一天就能刷 144 次，把"用过 3 次"这种判据直接冲爆。
 *
 * @param {{records:Array}} card
 * @param {string[]} ids  命中的记录 id
 * @param {{now?:number, minGapMs?:number}} options
 * @returns {{touched:number, skipped:number, ids:string[]}}
 */
export function touchMatchedSkills(card, ids, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const minGapMs = Number.isFinite(Number(options.minGapMs)) ? Number(options.minGapMs) : 6 * 3_600_000;
  const wanted = new Set(asArray(ids).map(String).filter(Boolean));
  const touchedIds = [];
  let skipped = 0;
  if (!wanted.size) return { touched: 0, skipped: 0, ids: [] };
  for (const record of asArray(card?.records)) {
    if (!record || !wanted.has(String(record.id))) continue;
    // 只看**真实的 hits**，不能用 hitsOf 的兜底（它会把 createdAt/lastSeenAt 当成 hits，
    // 导致新记录一出生就被判成"刚用过"，第一次要等 6 小时才记得上）。
    const realHits = asArray(record.hits).map((t) => timeOf(t, 0)).filter((t) => t > 0);
    const last = realHits.length ? Math.max(...realHits) : 0;
    if (last && now - last < minGapMs) { skipped += 1; continue; }
    if (touchMemory(record, now)) touchedIds.push(String(record.id));
  }
  return { touched: touchedIds.length, skipped, ids: touchedIds };
}

/**
 * 晋级：S 过阈值且用过 ≥N 次 → 进 skill 层（d 变 0.25，之后几乎不掉）。
 * 返回晋级条数。**只改字段，不改变注入**。
 */
export function promoteIfReady(card, cfg = {}, now = Date.now()) {
  const threshold = Number.isFinite(Number(cfg.promoteThreshold)) ? Number(cfg.promoteThreshold) : PROMOTE_THRESHOLD;
  const minHits = Number.isFinite(Number(cfg.promoteMinHits)) ? Number(cfg.promoteMinHits) : PROMOTE_MIN_HITS;
  let n = 0;
  for (const record of asArray(card?.records)) {
    if (!record || record.layer !== 'recent' || record.pinned) continue;
    if (hitsOf(record).length < minHits) continue;
    if (strengthOf(record, now, cfg) < threshold) continue;
    record.layer = 'skill';
    record.d = LAYER_D.skill;
    n += 1;
  }
  return n;
}

/**
 * 退役：skill 层长期没再用，且 S 跌破下限 → 降回 recent（**不删数据**）。
 *
 * ⚠️ 2026-12-12：**默认关闭**（cfg.retireEnabled !== true 时直接返回 0）。
 * 原因：`retireAfterDays=90` 是我们自己拍的，没核到权威原文（Bjork 的存储/提取强度区分、
 * Jost 定律都还没核到全文）。在核到之前，不用未经验证的阈值去动她的记忆层。
 * 数据本身从来不删——原文一直在全量卡里。
 */
export function retireIfStale(card, cfg = {}, now = Date.now()) {
  if (cfg?.retireEnabled !== true) return 0;
  const days = Number.isFinite(Number(cfg.retireAfterDays)) ? Number(cfg.retireAfterDays) : RETIRE_AFTER_DAYS;
  const floor = Number.isFinite(Number(cfg.retireThreshold)) ? Number(cfg.retireThreshold) : RETIRE_THRESHOLD;
  let n = 0;
  for (const record of asArray(card?.records)) {
    if (!record || record.layer !== 'skill' || record.pinned) continue;
    const last = timeOf(record.lastSeenAt, 0);
    if (last && (now - last) / 86_400_000 < days) continue;
    if (strengthOf(record, now, cfg) >= floor) continue;
    record.layer = 'recent';
    record.d = null;
    n += 1;
  }
  return n;
}
