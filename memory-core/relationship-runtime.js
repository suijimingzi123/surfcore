// SPDX-License-Identifier: MIT
// relationship-runtime.js —— 关系随聊天变化（2026-12-15）
import { ensureRelation } from './relationship-store.js';
import { recordInteraction, relationTier } from './relationship.js';

const CONFLICT_RE = /吵架|绝交|分手|滚|闭嘴|烦死了|讨厌你|不理你|拉黑|闹掰/;
const BOUNDARY_RE = /别说了|不想聊这个|别问|不要提/;
const SUPPORT_RE = /谢谢|抱抱|安慰|辛苦了|对不起|和好|别难过|心疼/;

export function detectSignal(text) {
  const s = String(text ?? '');
  if (CONFLICT_RE.test(s)) return 'conflict';
  if (BOUNDARY_RE.test(s)) return 'boundaryViolation';
  if (SUPPORT_RE.test(s)) return 'support';
  return null;
}

/** 用一句话更新关系：有信号才动，没信号只是刷新最后互动时间。 */
export function applyChatToRelationship(data, { personId, name = '', platform = 'qq', text = '', now = Date.now() } = {}) {
  const rel = ensureRelation(data, { personId, name, platform, now });
  const type = detectSignal(text);
  const next = type ? { ...recordInteraction(rel, { type }, now, data.config?.relationship ?? {}) } : rel;
  next.lastInteractionAt = now;
  next.tier = relationTier(next);   // 永远重算，不信旧字段
  const idx = (data.relations ?? []).findIndex((r) => r.personId === next.personId);
  if (idx >= 0) data.relations[idx] = next; else (data.relations ??= []).push(next);
  return { relation: next, signal: type };
}

/** 手动打标签（不绝对：只改标签/边界，不锁死 tier）。 */
export function setRelationTag(data, { personId, name = '', tag = '', now = Date.now() } = {}) {
  const rel = ensureRelation(data, { personId, name, platform: 'qq', now });
  const t = String(tag ?? '').trim();
  if (t) rel.tags = [...new Set([...(rel.tags ?? []), t])];
  return rel;
}
