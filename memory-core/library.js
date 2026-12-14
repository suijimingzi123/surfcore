// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * library.js —— "一个大库 + 连接"（2026-12-13）
 *
 * 设计动机（主人 2026-12-12）：
 *   "小分区不太行，很明显和人脑的逻辑相背。还是建一个大库让相关工作区在里面畅所欲言，
 *    这就很符合神经元了，刚好弥补了要对什么感兴趣这件事，而不是逮住一件事去熟练它。"
 *
 * 所以这里不是"方舟一个小库、B站一个小库"，而是：
 *   · **一个库**：所有来源写进同一份 append-only 记录（lane 只是来源标签，不是隔离区）
 *   · **边**：同时段同场景出现、共享关键词、被同一件事引用 → 连一条
 *   · **兴趣**：不靠人指定，而是看哪片区域连接最密（中心性）
 *
 * 全部纯计算，零模型、零 token。
 */
import fs from 'node:fs';
import path from 'node:path';

export function libraryPaths(options = {}) {
  const dir = options.dir || process.env.LIBRARY_DIR || path.join(process.cwd(), 'state');
  return { dir, entries: path.join(dir, 'library.jsonl'), edges: path.join(dir, 'library-edges.json') };
}

const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const tsOf = (e) => {
  const t = Date.parse(String(e?.at ?? ''));
  return Number.isFinite(t) ? t : 0;
};

/**
 * 剥掉会污染关键词的噪声（2026-12-13）：
 *   · 开头的 @昵称（群里每条消息都带，会被当成"共同话题"）
 *   · 【…】/[…] 这类引用块
 *   · （…）/ (…) 里的补充说明
 */
export function trimNoise(text) {
  let s = String(text ?? '');
  s = s.replace(/^\s*@\S+\s*/g, '');                 // 开头的 @昵称
  s = s.replace(/【[^】]*】/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  s = s.replace(/（[^）]*）/g, ' ').replace(/\([^)]*\)/g, ' ');
  return s.trim();
}

/** 关键词抽取：中文按 2-gram 粗切 + 英文/数字整词。纯规则，不用模型。 */
export function keywordsOf(text, limit = 24) {
  const t = trimNoise(text);
  const out = new Set();
  for (const w of t.match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) ?? []) out.add(w.toLowerCase());
  const han = t.replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i + 2 <= han.length && out.size < limit * 2; i += 1) out.add(han.slice(i, i + 2));
  return [...out].slice(0, limit);
}

/** 追加一条记录（append-only，不覆盖）。 */
export function appendEntry(entry, options = {}) {
  const { entries, dir } = libraryPaths(options);
  fs.mkdirSync(dir, { recursive: true });
  const at = entry?.at ?? new Date().toISOString();
  const record = {
    id: String(entry?.id ?? `lib_${Date.parse(at) || Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    at,
    lane: String(entry?.lane ?? 'general'),
    text: String(entry?.text ?? '').slice(0, 4000),
    tags: Array.isArray(entry?.tags) ? entry.tags.map(String).slice(0, 12) : [],
    refs: Array.isArray(entry?.refs) ? entry.refs.map(String).slice(0, 8) : [],
  };
  fs.appendFileSync(entries, `${JSON.stringify(record)}\n`, 'utf8');
  return record;
}

/** 读全部记录（坏行跳过）。 */
export function readEntries(options = {}) {
  const { entries } = libraryPaths(options);
  if (!fs.existsSync(entries)) return [];
  const out = [];
  for (const line of fs.readFileSync(entries, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object' && o.id) out.push(o);
    } catch {}
  }
  return out;
}

/**
 * 算边：三路合并（权重相加）
 *   ① 同时段同 lane（默认 5 分钟内）          权重 1
 *   ② 共享关键词 ≥3 个（2-gram）              权重 1 + 重合数×0.5
 *   ③ refs 互相指向同一对象                   权重 2
 * 只保留权重 ≥ minWeight 的边。
 */

/** 同来源内按时间**连相邻**（中间夹了别的来源也没关系）。 */
function linkAdjacentSameLane(list, windowMs, add) {
  const byLane = new Map();
  for (const r of list) {
    if (!byLane.has(r.lane)) byLane.set(r.lane, []);
    byLane.get(r.lane).push(r);
  }
  for (const arr of byLane.values()) {
    arr.sort((x, y) => tsOf(x) - tsOf(y));
    for (let i = 0; i < arr.length - 1; i += 1) {
      if (tsOf(arr[i + 1]) - tsOf(arr[i]) > windowMs) continue;
      add(arr[i].id, arr[i + 1].id, 1);
    }
  }
}

const MIN_EDGE_TEXT = 12;   // 短于这个长度的记录不参与建边（它们没内容）

export function buildEdges(records, options = {}) {
  // 2026-12-13：关键词那条路在真实群聊数据上不可靠（昵称前缀/系统通知/短句），
  // 默认**关闭**；只在显式传 useKeywords:true 时才启用。
  const useKeywords = options.useKeywords === true;
  const windowMs = Number.isFinite(Number(options.windowMs)) ? Number(options.windowMs) : 5 * 60_000;
  const minWeight = Number.isFinite(Number(options.minWeight)) ? Number(options.minWeight) : 1.5;
  const maxPerNode = Number.isFinite(Number(options.maxPerNode)) ? Number(options.maxPerNode) : 8;
  // 注意：短句过滤**只作用于关键词路径**（见 ②），不能把短句整体排除——
  // 显式标签/引用/同来源相邻这些信号跟句子长短无关。
  const list = Array.isArray(records) ? records.filter((r) => r && r.id) : [];
  const kw = new Map(list.map((r) => [r.id, new Set(keywordsOf(r.text))]));
  // 文档频率过滤：出现在太多条记录里的 2-gram 多半是昵称/口头禅，不当连接依据。
  const df = new Map();
  for (const set of kw.values()) for (const k of set) df.set(k, (df.get(k) ?? 0) + 1);
  const dfCap = Math.max(10, Math.floor(list.length * 0.02));
  const common = new Set([...df.entries()].filter(([, n]) => n > dfCap).map(([k]) => k));
  const weights = new Map();   // "a|b" -> weight（a<b 保证唯一）

  const add = (a, b, w) => {
    if (a === b || !a || !b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    weights.set(key, (weights.get(key) ?? 0) + w);
  };

  // ① 同时段同 lane
  // ① 同来源内连相邻（按来源分组，避免被别的来源插队打断）
  linkAdjacentSameLane(list, windowMs, add);

  // ② 共享关键词（默认关闭，见上）
  if (useKeywords) for (let i = 0; i < list.length; i += 1) {
    if (String(list[i]?.text ?? '').trim().length < MIN_EDGE_TEXT) continue;
    const A = kw.get(list[i].id);
    if (!A || !A.size) continue;
    for (let j = i + 1; j < list.length; j += 1) {
      if (String(list[j]?.text ?? '').trim().length < MIN_EDGE_TEXT) continue;
      const B = kw.get(list[j].id);
      if (!B || !B.size) continue;
      let hit = 0;
      for (const k of A) if (B.has(k) && !common.has(k)) hit += 1;
      if (hit < 3) continue;
      // 2026-12-13 修正（两处）：
      //   ① 中文 2-gram 太宽松（同一个词就能把两条连上）→ 要求 ≥3 个共同 2-gram
      //   ② **关键词只能在时间窗口内连**：措辞相似但隔了很久的记录，不该被当成"相关"。
      //      跨时间的关联只允许走 refs（同一个视频/同一件事），那才是有意义的连接。
      const dt = Math.abs(tsOf(list[j]) - tsOf(list[i]));
      if (dt > windowMs) continue;
      add(list[i].id, list[j].id, 1 + hit * 0.5);
    }
  }

  // ③ 同一引用对象
  const byRef = new Map();
  for (const r of list) for (const ref of (r.refs ?? [])) {
    if (!byRef.has(ref)) byRef.set(ref, []);
    byRef.get(ref).push(r.id);
  }
  for (const ids of byRef.values()) {
    for (let i = 0; i < ids.length; i += 1) for (let j = i + 1; j < ids.length; j += 1) add(ids[i], ids[j], 2);
  }

  // 过滤 + 每点限流（防止大 hub 吞掉一切）
  const degree = new Map();
  const edges = [];
  for (const [key, weight] of [...weights.entries()].sort((a, b) => b[1] - a[1])) {
    if (weight < minWeight) continue;
    const [a, b] = key.split('|');
    const da = degree.get(a) ?? 0;
    const db = degree.get(b) ?? 0;
    if (da >= maxPerNode || db >= maxPerNode) continue;
    degree.set(a, da + 1);
    degree.set(b, db + 1);
    edges.push({ a, b, weight: Number(weight.toFixed(2)) });
  }
  return edges;
}

/** 从某条出发走 n 跳（BFS，按权重从大到小），返回命中的记录 id（含起点）。 */
export function walk(edges, startId, { hops = 2, limit = 10 } = {}) {
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a).push({ to: e.b, w: e.weight });
    adj.get(e.b).push({ to: e.a, w: e.weight });
  }
  const seen = new Set([startId]);
  let frontier = [startId];
  for (let h = 0; h < hops && seen.size < limit; h += 1) {
    const next = [];
    for (const id of frontier) {
      const ns = (adj.get(id) ?? []).slice().sort((x, y) => y.w - x.w);
      for (const n of ns) {
        if (seen.has(n.to)) continue;
        seen.add(n.to);
        next.push(n.to);
        if (seen.size >= limit) break;
      }
      if (seen.size >= limit) break;
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return [...seen];
}

/** 中心性最高的几条 = 她"感兴趣"的区域（不靠人指定）。 */
export function hubs(edges, records, { topN = 5, crossOnly = true } = {}) {
  const byIdAll = new Map((records ?? []).map((r) => [r.id, r]));
  const score = new Map();
  for (const e of edges) {
    // 2026-12-13：默认只统计**跨来源**的边。
    // 同一段闲聊内部的连接再多，也说明不了"她对什么感兴趣"，只能说明"这段聊得多"。
    if (crossOnly) {
      const la = byIdAll.get(e.a)?.lane;
      const lb = byIdAll.get(e.b)?.lane;
      if (!la || !lb || la === lb) continue;
    }
    score.set(e.a, (score.get(e.a) ?? 0) + e.weight);
    score.set(e.b, (score.get(e.b) ?? 0) + e.weight);
  }
  const byId = new Map((records ?? []).map((r) => [r.id, r]));
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([id, s]) => ({ id, score: Number(s.toFixed(2)), lane: byId.get(id)?.lane ?? '', text: String(byId.get(id)?.text ?? '').slice(0, 80) }));
}


/**
 * 话题级"兴趣"排行（2026-12-13 修正）。
 *
 * 为什么不用记录级 hubs：那个算出来是"哪一句话最中心"，很容易被一段闲聊霸榜。
 * 主人要问的是"她**对什么**感兴趣"，那是**话题**，不是某条记录。
 *
 * 做法：把每条边两端的 2-gram 关键词累加权重，按总分排序；
 * 只保留出现在 ≥2 条记录里的词（避免生僻词偶然登顶），并滤掉常见虚词 2-gram。
 */
const TOPIC_STOP = new Set([
  '我们', '你们', '他们', '这个', '那个', '什么', '怎么', '就是', '不是', '可以', '没有',
  '自己', '现在', '还是', '但是', '然后', '所以', '因为', '如果', '已经', '一个', '这样',
  '那样', '时候', '真的', '感觉', '知道', '觉得', '东西', '事情', '有点', '比较', '应该',
]);

export function topicHubs(edges, records, { topN = 10, minRecords = 2 } = {}) {
  const byId = new Map((records ?? []).map((r) => [r.id, r]));
  const kwCache = new Map();
  const kwOf = (id) => {
    if (!kwCache.has(id)) kwCache.set(id, new Set(keywordsOf(byId.get(id)?.text ?? '')));
    return kwCache.get(id);
  };
  const score = new Map();
  const seenIn = new Map();     // kw -> Set(recordId)
  for (const e of edges) {
    const ka = kwOf(e.a);
    const kb = kwOf(e.b);
    const shared = [...ka].filter((k) => kb.has(k));
    for (const k of shared) {
      if (TOPIC_STOP.has(k) || k.length < 2) continue;
      score.set(k, (score.get(k) ?? 0) + e.weight);
      if (!seenIn.has(k)) seenIn.set(k, new Set());
      seenIn.get(k).add(e.a);
      seenIn.get(k).add(e.b);
    }
  }
  return [...score.entries()]
    .filter(([k]) => (seenIn.get(k)?.size ?? 0) >= minRecords)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([k, s]) => ({ topic: k, score: Number(s.toFixed(2)), records: seenIn.get(k).size }));
}


/**
 * 按**显式标签**建边（2026-12-13 主力方案）。
 *
 * 只认三种可靠信号，不猜词义：
 *   · refs 重叠          → 权重 2/个（同一个视频、同一局、同一个任务）
 *   · tags 重叠          → 权重 1.5/个（她写笔记时自己打的标）
 *   · 同来源 + 时间相邻  → 权重 1（连成链，不做完全图）
 *
 * 高频 tag（出现超过 20% 的记录）自动降权为 0.3，避免"方舟"这种全库标签吞掉一切。
 */
export function buildLabelEdges(records, options = {}) {
  const windowMs = Number.isFinite(Number(options.windowMs)) ? Number(options.windowMs) : 5 * 60_000;
  const minWeight = Number.isFinite(Number(options.minWeight)) ? Number(options.minWeight) : 1.2;
  const maxPerNode = Number.isFinite(Number(options.maxPerNode)) ? Number(options.maxPerNode) : 8;
  const list = Array.isArray(records) ? records.filter((r) => r && r.id) : [];
  const weights = new Map();
  const add = (a, bb, w) => {
    if (!a || !bb || a === bb) return;
    const key = a < bb ? `${a}|${bb}` : `${bb}|${a}`;
    weights.set(key, (weights.get(key) ?? 0) + w);
  };

  // tag 频率（用于降权）
  const tagDf = new Map();
  for (const r of list) for (const tag of (r.tags ?? [])) tagDf.set(tag, (tagDf.get(tag) ?? 0) + 1);
  const tagWeightOf = (tag) => {
    const n = tagDf.get(tag) ?? 0;
    const ratio = list.length ? n / list.length : 0;
    // 只有"几乎每条都有"的标签（>50% 且绝对数量够多）才降权，否则小样本会被误伤
    return (ratio > 0.5 && n > 10) ? 0.3 : 1.5;
  };

  // refs / tags 两两配对（用倒排，避免 O(n²)）
  const byRef = new Map();
  for (const r of list) for (const ref of (r.refs ?? [])) {
    if (!byRef.has(ref)) byRef.set(ref, []);
    byRef.get(ref).push(r.id);
  }
  for (const ids of byRef.values()) {
    for (let i = 0; i < ids.length; i += 1) for (let j = i + 1; j < ids.length; j += 1) add(ids[i], ids[j], 2);
  }
  const byTag = new Map();
  for (const r of list) for (const tag of (r.tags ?? [])) {
    if (!byTag.has(tag)) byTag.set(tag, []);
    byTag.get(tag).push(r.id);
  }
  for (const [tag, ids] of byTag) {
    const w = tagWeightOf(tag);
    for (let i = 0; i < ids.length; i += 1) for (let j = i + 1; j < ids.length; j += 1) add(ids[i], ids[j], w);
  }

  // 同来源相邻（按来源分组，链式）
  linkAdjacentSameLane(list, windowMs, add);

  // 过滤 + 每点限流
  const degree = new Map();
  const edges = [];
  for (const [key, weight] of [...weights.entries()].sort((x, y) => y[1] - x[1])) {
    if (weight < minWeight) continue;
    const [a, bb] = key.split('|');
    const da = degree.get(a) ?? 0;
    const db = degree.get(bb) ?? 0;
    if (da >= maxPerNode || db >= maxPerNode) continue;
    degree.set(a, da + 1);
    degree.set(bb, db + 1);
    edges.push({ a, b: bb, weight: Number(weight.toFixed(2)) });
  }
  return edges;
}

/**
 * 话题排行（按显式 tag，不猜词）。返回 [{topic, score, records}]。
 */
const TAG_META_STOP = new Set([
  'qq', 'bili', 'bili'.toUpperCase(), 'shared', 'pet', 'self', 'owner', 'initial', 'emotion',
  'recent', 'skill', 'identity', 'event', 'clear', 'fuzzy', 'pinned', 'anchor', 'system', 'seed',
]);

export function tagHubs(edges, records, { topN = 10 } = {}) {
  const byId = new Map((records ?? []).map((r) => [r.id, r]));
  const score = new Map();
  const counts = new Map();
  for (const e of edges) {
    const tagsA = byId.get(e.a)?.tags ?? [];
    const tagsB = byId.get(e.b)?.tags ?? [];
    for (const tag of new Set([...tagsA, ...tagsB])) {
      // 2026-12-13：元数据标签（qq/self/owner/initial/emotion…）不是"话题"，只表示来源和字段。
      if (TAG_META_STOP.has(String(tag).toLowerCase())) continue;
      score.set(tag, (score.get(tag) ?? 0) + e.weight);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN)
    .map(([topic, s]) => ({ topic, score: Number(s.toFixed(2)), records: counts.get(topic) ?? 0 }));
}

/** 把边写盘（供检索/可视化用）。 */
export function saveEdges(edges, options = {}) {
  const { edges: file, dir } = libraryPaths(options);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), count: edges.length, edges }, null, 1)}\n`, 'utf8');
  return file;
}
