// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * channel.js —— 分区之间的通道（2026-12-14 P1）
 *
 * 蓝图 §2.2：分区之间只传**结构化摘要**，不读对方原文。
 * 现有雏形（memory-inbox / 桥接事件 / workspace-bus）缺三样：
 *   ① 统一格式   ② 容量上限   ③ 分派回执
 *
 * 本模块补这三样，纯函数 + 文件存储，0 token。
 */

/** 统一消息格式（字段名固定，方便以后换存储/换语言） */
export const SUMMARY_MAX = 120;

// 唯一 id 计数器（同毫秒多条消息也不会撞）
let SEQ = 0;

/**
 * 规范化一条通道消息。缺字段补默认，超出截断（不是拒绝）。
 * @returns {{from:string,to:string,kind:string,summary:string,confidence:number,refs:string[],at:number}|null}
 */
export function normalizeMessage(input, now = Date.now()) {
  if (!input || typeof input !== 'object') return null;
  const from = String(input.from ?? '').trim();
  const to = String(input.to ?? '').trim();
  if (!from || !to) return null;
  const summary = String(input.summary ?? '').trim();
  if (!summary) return null;
  const confidence = Number(input.confidence);
  SEQ += 1;
  return {
    id: `${from}|${to}|${now}|${SEQ}`,
    from,
    to,
    kind: String(input.kind ?? 'note').trim() || 'note',
    summary: summary.length > SUMMARY_MAX ? summary.slice(0, SUMMARY_MAX - 1) + '…' : summary,
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
    refs: (Array.isArray(input.refs) ? input.refs : []).map(String).slice(0, 8),
    at: Number.isFinite(Number(input.at)) ? Number(input.at) : now,
  };
}

/** 入队：超过容量丢最旧的（有上限，不是无限堆）。 */
export function enqueue(queue, message, { capacity = 200, now = Date.now() } = {}) {
  const msg = normalizeMessage(message, now);
  if (!msg) return { ok: false, queue, dropped: [], error: '消息格式不对：from/to/summary 必填' };
  const dropped = [];
  const next = [...(Array.isArray(queue) ? queue : []), msg];
  while (next.length > capacity) dropped.push(next.shift());
  return { ok: true, queue: next, dropped, message: msg };
}

/** 取给某分区的待处理消息（不删除）。 */
export function pendingFor(queue, to, { limit = 20 } = {}) {
  const target = String(to ?? '');
  return (Array.isArray(queue) ? queue : []).filter((m) => m && m.to === target && !m.deliveredAt).slice(0, limit);
}

/** 回执：标记已分派（不是删除，留痕）。 */
export function acknowledge(queue, ids, now = Date.now()) {
  const want = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  let changed = 0;
  const next = (Array.isArray(queue) ? queue : []).map((m) => {
    if (!m || !want.has(String(m.id ?? `${m.from}|${m.at}`))) return m;
    changed += 1;
    return { ...m, deliveredAt: now };
  });
  return { queue: next, changed };
}

/** 通道健康度（给刀/详情页看）。 */
export function channelStats(queue) {
  const list = Array.isArray(queue) ? queue : [];
  const backlog = list.filter((m) => !m.deliveredAt).length;
  return { total: list.length, backlog, delivered: list.length - backlog };
}
