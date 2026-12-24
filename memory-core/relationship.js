// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * relationship.js —— 社交记忆分区（2026-12-14 起）
 *
 * 这是**独立的大脑分区**，不塞进记忆卡：
 *   记忆卡管"发生了什么"，这里管"这个人是谁、我们到哪一步了"。
 *
 * 理论依据（不是拍脑袋）：
 *   · Dunbar 的亲密层（5/15/50/150）：关系是分层的，越往里人越少、越亲
 *     pubmed.ncbi.nlm.nih.gov/22506741/
 *   · Altman & Taylor 社会渗透理论：关系靠"自我披露"的**深度**和**广度**推进，
 *     且披露是**互惠**的（你多说一点，我才多说一点）
 *     参考综述：www.tandfonline.com/doi/full/10.1080/13527266.2026.2673388
 *
 * 设计原则：
 *   · 纯函数（可测、无 IO）
 *   · 数值保守：宁可当"熟人"，不轻易升"亲密"
 *   · 负面信号（冲突）降得比正面信号升得快（人对伤害更敏感）
 *   · 长期不联系会缓慢降温，但不会掉回陌生人
 */

export const TIERS = [
  { id: 'stranger', label: '陌生人', min: 0, maxDepth: 1, initiative: 'never' },
  { id: 'acquaintance', label: '熟人', min: 12, maxDepth: 2, initiative: 'reply' },
  { id: 'friend', label: '朋友', min: 32, maxDepth: 3, initiative: 'sometimes' },
  { id: 'close', label: '亲密', min: 58, maxDepth: 4, initiative: 'often' },
  { id: 'intimate', label: '挚友', min: 80, maxDepth: 5, initiative: 'free' },
];

/** 信号权重：正=升温，负=降温。冲突比善意更"重"。 */
export const SIGNAL_WEIGHTS = {
  selfDisclosure: 3,     // 对方主动说自己（按深度再乘）
  support: 2.5,          // 安慰/帮忙
  sharedActivity: 1.5,   // 一起玩/看/做事
  agreement: 0.8,        // 认同
  repaired: 2,           // 吵完和好（有修复价值）
  conflict: -6,          // 吵架/被冒犯
  ignored: -2.5,         // 被忽视
  boundaryViolation: -10,// 越界（碰了明确不想聊的）
};

/** 信任变化（可由 data.config.relationship.trust 覆盖）。 */
export const TRUST_DELTAS = { conflict: -4, repaired: 3, boundaryViolation: -8, positiveRate: 0.5 };

export function clamp(n, lo = 0, hi = 100) {
  const x = Number(n);
  if (!Number.isFinite(x)) return lo;
  return Math.max(lo, Math.min(hi, x));
}

/** 新建一段关系。默认陌生人，带基础信任。 */
export function createRelation({ personId, name = '', platform = 'qq', now = Date.now() } = {}) {
  return {
    personId: String(personId ?? ''),
    name: String(name ?? ''),
    platform: String(platform ?? 'qq'),
    intimacy: 0,
    trust: 10,
    tier: 'stranger',
    disclosure: { depth: 1, topics: [], sensitiveShared: 0 },
    boundaries: [],
    interactions: 0,
    // 2026-12-16（文献细化）：投入/披露广度/依恋，都是软字段、可空、可被后续推翻
    investment: 0,
    attachment: '',
    lastInteractionAt: now,
    createdAt: now,
    history: [],
  };
}

/** 当前层级（由亲密度决定，信任不足时压一级）。 */
export function relationTier(relation) {
  const intimacy = clamp(relation?.intimacy ?? 0);
  const trust = clamp(relation?.trust ?? 0);
  let tier = TIERS[0];
  for (const t of TIERS) if (intimacy >= t.min) tier = t;
  // 信任不够，不许进"亲密"以上（防"聊得多就以为很熟"）
  if (tier.id === 'close' && trust < 45) return 'friend';
  if (tier.id === 'intimate' && trust < 70) return 'close';
  return tier.id;
}

/** 记录一次互动并更新关系。返回新对象（不修改入参）。 */
export function recordInteraction(relation, signal = {}, now = Date.now(), recipe = {}) {
  const rel = { ...relation };
  const type = String(signal.type ?? '');
  const weights = recipe.weights && typeof recipe.weights === 'object' ? { ...SIGNAL_WEIGHTS, ...recipe.weights } : SIGNAL_WEIGHTS;
  const trust = recipe.trust && typeof recipe.trust === 'object' ? { ...TRUST_DELTAS, ...recipe.trust } : TRUST_DELTAS;
  const weight = signal.weight ?? weights[type] ?? 0;
  const depth = clamp(signal.depth ?? 1, 1, 5);

  // 披露：深度越大，升温越多；且受"互惠"影响（对方先说自己，才更容易信任）
  const gain = type === 'selfDisclosure' ? weight * (0.6 + depth * 0.4) : weight;
  rel.intimacy = clamp((rel.intimacy ?? 0) + gain);
  rel.trust = clamp((rel.trust ?? 0) + (type === 'conflict' ? trust.conflict : type === 'repaired' ? trust.repaired : type === 'boundaryViolation' ? trust.boundaryViolation : Math.max(0, gain) * trust.positiveRate));

  if (type === 'selfDisclosure') {
    rel.disclosure = {
      depth: Math.max(rel.disclosure?.depth ?? 1, depth),
      topics: [...new Set([...(rel.disclosure?.topics ?? []), ...(Array.isArray(signal.topics) ? signal.topics : [])])].slice(-20),
      sensitiveShared: (rel.disclosure?.sensitiveShared ?? 0) + (signal.sensitive ? 1 : 0),
    };
  }
  if (type === 'boundaryViolation' && signal.topic) {
    rel.boundaries = [...new Set([...(rel.boundaries ?? []), String(signal.topic)])].slice(-20);
  }

  rel.interactions = (rel.interactions ?? 0) + 1;
  rel.investment = Number(rel.investment ?? 0) + 1;   // 一起聊/做事就是投入（软计数）
  rel.lastInteractionAt = now;
  rel.history = [...(rel.history ?? []), { at: now, type, weight: gain, depth }].slice(-50);
  rel.tier = relationTier(rel);
  return rel;
}

/** 时间降温：多久没联系，慢慢变淡（但不会掉回陌生人）。 */
export function decayRelation(relation, now = Date.now(), { perDay = 0.15, floor = 6 } = {}) {
  const last = Number(relation?.lastInteractionAt ?? now);
  const days = Math.max(0, (now - last) / 86_400_000);
  if (!days) return { ...relation };
  // 2026-12-14：地板只做"下限保护"，**绝不能反向抬高**（否则 5.4→6 越放越亲）
  const current = clamp(relation.intimacy ?? 0);
  const next = Math.min(current, Math.max(floor, current - days * perDay));
  // 2026-12-16：不宽恕随时间慢慢下降（N=245 纵向研究）→ 信任按天缓慢回升到 40（只升不降，软上限）
  const curTrust = Number(relation.trust ?? 0);
  const trustNext = curTrust < 40 ? Math.min(40, curTrust + days * 0.05) : curTrust;
  const rel = { ...relation, intimacy: next, trust: trustNext, tier: 'stranger' };
  rel.tier = relationTier(rel);
  return rel;
}

/** 这一级关系能说什么深度的话（给注入/发言用）。 */
export function disclosurePolicy(relation) {
  // 2026-12-14：永远按当前亲密度/信任重算 tier，不信可能过期的 tier 字段
  const tierId = relationTier(relation);
  const tier = TIERS.find((t) => t.id === tierId) ?? TIERS[0];
  const boundaries = relation?.boundaries ?? [];
  return {
    tier: tier.id,
    label: tier.label,
    maxDepth: tier.maxDepth,
    initiative: tier.initiative,
    // 深层话题要谨慎
    cautious: tier.maxDepth <= 2,
    avoidTopics: boundaries.slice(0, 10),
  };
}

/** 一句话概括（给注入用，短）。 */
export function summarizeRelation(relation) {
  const p = disclosurePolicy(relation);
  return `关系：${p.label}（亲密 ${Math.round(relation?.intimacy ?? 0)} / 信任 ${Math.round(relation?.trust ?? 0)}）`
    + `；可聊深度 ${p.maxDepth}/5；主动程度 ${p.initiative}`
    + (p.avoidTopics.length ? `；避开：${p.avoidTopics.join('、')}` : '');
}
