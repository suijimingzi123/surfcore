// SPDX-License-Identifier: MIT
// attention.js —— 注意力 / 信息接收中心（2026-12-19 规则层骨架）
//
// 依据（私有研究稿 SUBCONSCIOUS-GATE-LITERATURE.md）：
//   双过程(Type1)、前注意显性特征、突显 vs 目标驱动、信号检测(误报/漏报代价)、
//   通知中断代价(打断要克制)、信息觅食(预览=信息气味)、探索-利用。
//
// 设计原则：
//   · 新消息默认重要（默认有通知/预览）——她看完再降级/静默/屏蔽
//   · 通知 ≠ 加载进上下文（tier 1 只预览；进模型要她点开/深看）
//   · 第一层只看显性特征（@/名字/关键词/发送者/来源）——零 token
//   · 安全类不可静默；主人不特殊（没有 owner 强制）
//   · 纯函数，不写盘；不产生任何网络/模型调用。

export const ATTENTION_LEVELS = ['block', 'silent', 'notify', 'important'];

import { scoreSalience } from './salience-recipe.js';
export const INVESTMENT_TIERS = {
  0: '静默（只归档）',
  1: '提示（预览）',
  2: '浅回（低消耗）',
  3: '深回（检索短期上下文）',
  4: '全开（她主动选择）',
};

export function createAttentionState(now = Date.now()) {
  return {
    version: 1,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    items: [],
    policies: [], // {scope:'sender'|'channel'|'keyword'|'source', value, level}
    prefs: { keywords: [], importantSenders: [], safetySources: ['system-safety'] },
    events: [],
  };
}

const overlap = (hay, kw) => Boolean(kw) && String(hay ?? '').includes(kw);

/** 第一层（Type 1）：只看显性特征。返回 {score, reasons[]}。 */
export function salienceOf(item, prefs = {}) {
  // 2026-12-23：配方可由状态里的 prefs.salienceRecipe 提供（外周数据；缺省用默认配方）
  const recipe = Array.isArray(prefs.salienceRecipe) && prefs.salienceRecipe.length ? prefs.salienceRecipe : undefined;
  return scoreSalience(item, recipe ? { prefs, recipe } : { prefs });
}

/** 匹配她的策略；返回最高优先级的 level（block > silent > important > notify）。 */
export function policyLevelOf(item, state) {
  const pols = Array.isArray(state?.policies) ? state.policies : [];
  const safety = (state?.prefs?.safetySources ?? []).includes(String(item?.source ?? ''));
  let level = 'notify';
  const rank = { notify: 1, important: 2, silent: 3, block: 4 };
  for (const p of pols) {
    const hit = (p.scope === 'sender' && String(p.value) === String(item?.senderId))
      || (p.scope === 'channel' && String(p.value) === String(item?.channel))
      || (p.scope === 'keyword' && p.value && overlap(item?.text, p.value))
      || (p.scope === 'source' && String(p.value) === String(item?.source));
    if (!hit) continue;
    if (rank[p.level] > rank[level]) level = p.level;
  }
  if (safety && (level === 'silent' || level === 'block')) level = 'important'; // 安全类不可静默
  return level;
}

/** 投入档：0~4。默认新消息 = 1（提示/预览）；通知 ≠ 加载。 */
export function tierOf(item, state) {
  const level = policyLevelOf(item, state);
  if (level === 'block' || level === 'silent') return 0;
  const s = salienceOf(item, state?.prefs ?? {}).score;
  if (level === 'important') return 2;
  const thr = Number.isFinite(Number(state?.prefs?.tierThreshold)) ? Number(state.prefs.tierThreshold) : 45;
  return s >= thr ? 2 : 1;
}

/** 新消息入箱：默认重要（notification=true）；按 id 去重（不另建去重库）。 */
export function addItem(state, item, now = Date.now()) {
  const id = String(item?.id ?? '');
  if (!id || !String(item?.text ?? '').trim()) return { added: false, reason: 'invalid' };
  if ((state.items ?? []).some((x) => String(x.id) === id)) return { added: false, reason: 'duplicate' };
  const safe = (state.prefs?.safetySources ?? []).includes(String(item.source ?? ''));
  const sal = salienceOf(item, state.prefs);
  const rec = {
    id,
    source: String(item.source ?? ''),
    channel: String(item.channel ?? ''),
    senderId: String(item.senderId ?? ''),
    senderName: String(item.senderName ?? ''),
    atSelf: item.atSelf === true,
    quoteSelf: item.quoteSelf === true,
    isDirect: item.isDirect === true,
    text: String(item.text ?? '').slice(0, 2000),
    receivedAt: new Date(item.at ?? now).toISOString(),
    state: 'unread',
    tier: 1,
    notification: !safe ? true : true, // 新消息默认重要
    salience: sal,
    interest: 0.5,
    safety: safe,
    folded: false,
  };
  rec.tier = tierOf(rec, state);
  state.items.push(rec);
  state.updatedAt = new Date(now).toISOString();
  return { added: true, item: rec };
}

export function setPolicy(state, { scope, value, level }, now = Date.now()) {
  if (!ATTENTION_LEVELS.includes(level) || !scope || !value) return false;
  const i = state.policies.findIndex((p) => p.scope === scope && String(p.value) === String(value));
  if (i >= 0) state.policies[i].level = level;
  else state.policies.push({ scope, value: String(value), level });
  state.updatedAt = new Date(now).toISOString();
  return true;
}

/** 她的动作：open/reply/ignore/important/downgrade/silent/block。记进 events（可学习兴趣）。 */
export function applyAction(state, id, action, { now = Date.now(), scope, value } = {}) {
  const item = (state.items ?? []).find((x) => String(x.id) === String(id));
  if (!item) return { ok: false, reason: 'not-found' };
  if (action === 'open') { item.state = 'seen'; item.tier = Math.max(item.tier, 3); }
  else if (action === 'reply') { item.state = 'replied'; item.tier = Math.max(item.tier, 3); item.interest = Math.min(1, (item.interest ?? 0.5) + 0.15); }
  else if (action === 'ignore') { item.state = 'dismissed'; item.interest = Math.max(0, (item.interest ?? 0.5) - 0.1); }
  else if (action === 'important') { item.tier = Math.max(item.tier, 2); setPolicy(state, { scope: scope || 'sender', value: value || item.senderId, level: 'important' }, now); }
  else if (action === 'downgrade') { item.tier = 1; setPolicy(state, { scope: scope || 'channel', value: value || item.channel, level: 'notify' }, now); }
  else if (action === 'silent') { item.tier = 0; setPolicy(state, { scope: scope || 'channel', value: value || item.channel, level: 'silent' }, now); }
  else if (action === 'block') { item.tier = 0; setPolicy(state, { scope: scope || 'sender', value: value || item.senderId, level: 'block' }, now); }
  else return { ok: false, reason: 'unknown-action' };
  state.events = [...(state.events ?? []), { at: new Date(now).toISOString(), id: String(id), action }].slice(-500);
  state.updatedAt = new Date(now).toISOString();
  return { ok: true, item };
}

/** 未读保留：3 天完整，3~7 天折叠，>7 天清掉；她标重要的可留 30 天。 */
export function prune(state, now = Date.now(), { fullDays = 3, foldDays = 7, importantDays = 30 } = {}) {
  const DAY = 86_400_000;
  const out = [];
  let folded = 0; let removed = 0;
  for (const it of state.items ?? []) {
    const age = now - Date.parse(it.receivedAt || 0);
    const keepDays = it.tier >= 2 ? importantDays : foldDays;
    if (age > keepDays * DAY) { removed += 1; continue; }
    if (age > fullDays * DAY && !it.folded) { it.folded = true; folded += 1; }
    out.push(it);
  }
  state.items = out;
  return { folded, removed };
}

export function stats(state) {
  const by = {};
  for (const it of state.items ?? []) by[it.state] = (by[it.state] ?? 0) + 1;
  return { total: (state.items ?? []).length, byState: by, policies: (state.policies ?? []).length };
}


/** 简陋版潜意识（v0，无模型）：按显性突显 + 她过去点开/回复的偏好词打分。 */
export function textFeatures(text) {
  const segs = String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((s) => s.length >= 2);
  const out = [];
  for (const seg of segs) {
    if (seg.length <= 4) { out.push(seg); continue; }
    for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
  }
  return out;
}

export function interestProfile(state) {
  const counts = new Map();
  const items = new Map((state?.items ?? []).map((x) => [String(x.id), x]));
  for (const ev of state?.events ?? []) {
    const w = ev.action === 'reply' || ev.action === 'open' ? 1 : ev.action === 'ignore' ? -1 : 0;
    if (!w) continue;
    const it = items.get(String(ev.id)); if (!it) continue;
    for (const f of textFeatures(it.text)) counts.set(f, (counts.get(f) ?? 0) + w);
  }
  return counts;
}

export function interestingScore(item, state) {
  const sal = salienceOf(item, state?.prefs ?? {});
  let score = sal.score;
  const prof = interestProfile(state);
  let hit = 0;
  for (const f of new Set(textFeatures(item.text))) { const w = prof.get(f); if (w > 0) hit += 1; else if (w < 0) hit -= 1; }
  const sw = state?.prefs?.subconsciousWeights ?? {};
  const wInterest = Number.isFinite(Number(sw.interest)) ? Number(sw.interest) : 6;
  const wReplied = Number.isFinite(Number(sw.repliedSender)) ? Number(sw.repliedSender) : 2;
  score += hit * wInterest;
  // 同发送者过去被回复过的轻微加权/被忽略的轻微减权
  for (const ev of state?.events ?? []) {
    if (ev.action === 'reply' && ev.itemSender && ev.itemSender === item.senderId) score += wReplied;
  }
  return { score, reasons: sal.reasons, interestHits: hit };
}

/** 捡漏版：从待看里挑“可能值得看”的前 N 条（v0 规则，等数据够了再换模型）。 */
export function pickInteresting(state, { limit = 5 } = {}) {
  const items = (state?.items ?? []).filter((x) => (x.state === 'unread' || x.state === 'seen') && tierOf(x, state) > 0);
  return items.map((it) => ({ it, sc: interestingScore(it, state) })).sort((a, b) => b.sc.score - a.sc.score).slice(0, limit).map((x) => x.it);
}
