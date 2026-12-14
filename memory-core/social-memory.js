// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * social-memory.js —— 轻量记忆的"新鲜度"过滤（2026-12-12）
 *
 * 事故：私聊的「进行中话题」里挂着一条 **68 小时前**的事（"主人答应明天让我上手打一局方舟"），
 * 每轮都注入。桥接写入端有 24h 清理，但**注入端没有过滤**，所以只要她没再调用 append，
 * 旧话题就永远挂在提示词里 —— 肥鱼自己都抱怨"记忆卡还是旧的（进行中话题还挂着四千分钟前那条）"。
 *
 * 这里把过滤抽成纯函数：注入前先过一遍，超期的不给看。
 */
export const TOPIC_TTL_MS = 24 * 3_600_000;   // 超过 24 小时没再提起 → 不再注入
export const THOUGHT_TTL_MS = 2 * 3_600_000;  // 想说没说的，2 小时就过期
export const TOPIC_SHOW_MAX = 6;              // 最多展示几条（原来 10）

/**
 * 过滤"进行中的话题"。
 * @param {Array} topics
 * @param {{now?:number, ttlMs?:number, max?:number}} options
 */
export function liveTopics(topics, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const ttlMs = Number.isFinite(Number(options.ttlMs)) ? Number(options.ttlMs) : TOPIC_TTL_MS;
  const max = Number.isFinite(Number(options.max)) ? Number(options.max) : TOPIC_SHOW_MAX;
  const list = Array.isArray(topics) ? topics : [];
  const live = list.filter((t) => {
    if (!t || !String(t.text ?? '').trim()) return false;
    const at = Number(t.lastMentionAt);
    if (!Number.isFinite(at) || at <= 0) return false;   // 没有时间戳的一律不注入（避免永久挂住）
    return now - at < ttlMs;
  });
  // 按"最近提起"升序排，再取末尾 N 条 —— 直接 slice(-N) 取的是数组末尾，
  // 数组顺序不可靠（可能最老的在后面），会把最老的当成最新的注入。
  live.sort((a, b) => Number(a.lastMentionAt) - Number(b.lastMentionAt));
  return live.slice(-max);
}

/**
 * 过滤"想说但还没说的"。
 * @param {Array} thoughts
 * @param {{now?:number, ttlMs?:number, max?:number}} options
 */
export function liveThoughts(thoughts, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const ttlMs = Number.isFinite(Number(options.ttlMs)) ? Number(options.ttlMs) : THOUGHT_TTL_MS;
  const max = Number.isFinite(Number(options.max)) ? Number(options.max) : TOPIC_SHOW_MAX;
  const list = Array.isArray(thoughts) ? thoughts : [];
  return list.filter((t) => {
    if (!t || !String(t.text ?? '').trim()) return false;
    if (t.expiresAt) return now < Number(t.expiresAt);
    const at = Number(t.createdAt ?? t.at ?? 0);
    return Number.isFinite(at) && at > 0 && now - at < ttlMs;
  }).slice(-max);
}
