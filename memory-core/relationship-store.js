// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * relationship-store.js —— 社交分区的存储与注入（2026-12-14）
 *
 * 分区原则：**独立存储**，不塞进记忆卡。
 *   state/relationships.json    （每人一条关系记录）
 *
 * 文件名/位置由调用方传入（仓库 state 或 ~/.dsh 皆可），默认用仓库 state。
 * 纯 IO + 纯函数组合，便于测试（测试用临时目录）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRelation, recordInteraction, decayRelation, disclosurePolicy, relationTier, summarizeRelation } from './relationship.js';

const EMPTY = { version: 1, updatedAt: '', relations: [] };

export function relationshipsPath(baseDir) {
  return path.join(baseDir, 'relationships.json');
}

export function loadRelationships(baseDir) {
  try {
    const raw = fs.readFileSync(relationshipsPath(baseDir), 'utf8');
    const data = JSON.parse(raw);
    return { version: 1, updatedAt: data.updatedAt ?? '', config: (data.config && typeof data.config === 'object') ? data.config : undefined, relations: Array.isArray(data.relations) ? data.relations : [] };
  } catch {
    return { ...EMPTY, relations: [] };
  }
}

export function saveRelationships(baseDir, data, now = Date.now()) {
  fs.mkdirSync(baseDir, { recursive: true });
  const out = { version: 1, updatedAt: new Date(now).toISOString(), ...(data.config && typeof data.config === 'object' ? { config: data.config } : {}), relations: data.relations ?? [] };
  fs.writeFileSync(relationshipsPath(baseDir), JSON.stringify(out, null, 2) + '\n', 'utf8');
  return out;
}

/** 找到某人；没有就建一个陌生人。 */
export function ensureRelation(data, { personId, name = '', platform = 'qq', now = Date.now() }) {
  const id = String(personId ?? '');
  let rel = (data.relations ?? []).find((r) => r.personId === id);
  if (!rel) {
    rel = createRelation({ personId: id, name, platform, now });
    data.relations = [...(data.relations ?? []), rel];
  } else if (name && rel.name !== name) {
    rel = { ...rel, name };
    data.relations = data.relations.map((r) => (r.personId === id ? rel : r));
  }
  return rel;
}

/** 记一次互动（写回 data）。 */
export function applyInteraction(data, { personId, name, platform, signal, now = Date.now() }) {
  const rel = ensureRelation(data, { personId, name, platform, now });
    const next = recordInteraction(rel, signal ?? {}, now, data.config?.relationship ?? {});
  data.relations = data.relations.map((r) => (r.personId === next.personId ? next : r));
  return next;
}

/** 全量时间降温（每维护一次跑一遍）。 */
export function decayAll(data, now = Date.now()) {
  data.relations = (data.relations ?? []).map((r) => decayRelation(r, now));
  return data;
}

/**
 * 生成注入块（短）。只给"当前对话对象"，不把所有人的关系抖出来。
 * @param {object} data relationships.json 内容
 * @param {{personId?:string, name?:string, maxChars?:number}} options
 */
export function renderRelationshipBlock(data, options = {}) {
  const max = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 90;
  const people = data?.relations ?? [];
  if (!people.length) return '';
  let rel = null;
  if (options.personId) rel = people.find((r) => r.personId === String(options.personId)) ?? null;
  if (!rel && options.name) rel = people.find((r) => r.name === String(options.name)) ?? null;
  if (!rel) return '';
  const p = disclosurePolicy(rel);
  const line = summarizeRelation(rel);
  const text = `## 这个人的关系\n- ${line}`;
  return text.length > max + 40 ? text.slice(0, max + 40) + '…' : text;
}

/** 关系概览（给详情页/调试用）。 */
export function relationshipOverview(data) {
  return (data?.relations ?? [])
    .slice()
    .sort((a, b) => (b.intimacy ?? 0) - (a.intimacy ?? 0))
    .map((r) => ({ personId: r.personId, name: r.name, tier: relationTier(r), intimacy: Math.round(r.intimacy ?? 0), trust: Math.round(r.trust ?? 0) }));
}
