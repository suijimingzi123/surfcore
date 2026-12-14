// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * tiers.js —— 档位与预算（2026-12-14 操作台）
 *
 * 主人要求：
 *   · 刀能随时调节，给操作台；别人额度爆了不能只能关闭
 *   · 小弹窗只显示档位；网页显示详细数值 + 区间
 *   · 要给「区间 ↔ token 消耗」的方程/比例（免得被说诈骗）
 *   · 肥鱼状态也用同一格式显示 + 算法说明
 *
 * 设计：档位只决定**预算**，不改变规则；规则（工作记忆 4 条、语义硬预算）不随档位变。
 * token 估算：中文约 0.7 token/字（保守估计，实际因模型而异），公式写在 estimate()。
 */

export const TOKENS_PER_CHAR = 0.7;

/** 三档：省 / 标准 / 高。每档给出预算与区间。 */
export const TIERS = {
  saver: {
    id: 'saver',
    label: '省',
    summary: '省 token：只带最必要的',
    budgets: { wm: 100, em: 80, sm: 100, pm: 60, persona: 100, global: 320 },
    ranges: { wm: [80, 120], em: [60, 100], sm: [80, 120], pm: [40, 80], persona: [80, 120], global: [280, 360] },
  },
  standard: {
    id: 'standard',
    label: '标准',
    summary: '默认：平衡记忆与费用',
    budgets: { wm: 140, em: 120, sm: 150, pm: 100, persona: 160, global: 480 },
    ranges: { wm: [120, 160], em: [100, 140], sm: [120, 180], pm: [80, 120], persona: [140, 200], global: [400, 560] },
  },
  rich: {
    id: 'rich',
    label: '高',
    summary: '记得多：适合长对话/重要日子',
    budgets: { wm: 180, em: 160, sm: 220, pm: 140, persona: 220, global: 720 },
    ranges: { wm: [160, 200], em: [140, 180], sm: [180, 260], pm: [120, 160], persona: [200, 240], global: [600, 800] },
  },
};

export const DEFAULT_TIER = 'standard';

export function tierOf(id) {
  return TIERS[String(id ?? '')] ?? TIERS[DEFAULT_TIER];
}

/** token 估算：字数 × 0.7（保守）。返回整数。 */
export function estimateTokens(chars) {
  const n = Number(chars);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * TOKENS_PER_CHAR);
}

/** 档位说明（给浮窗/详情页用）。 */
export function describeTier(id) {
  const t = tierOf(id);
  return {
    id: t.id,
    label: t.label,
    summary: t.summary,
    budgets: { ...t.budgets },
    ranges: { ...t.ranges },
    estimate: {
      chars: t.budgets.global,
      tokens: estimateTokens(t.budgets.global),
      formula: 'tokens ≈ 字数 × 0.7（保守估计，中文）',
    },
  };
}

/** 全部档位（详情页列表用）。 */
export function listTiers() {
  return Object.values(TIERS).map((t) => describeTier(t.id));
}

/** 校验一个档位 id 是否合法。 */
export function isTierId(id) {
  return Object.prototype.hasOwnProperty.call(TIERS, String(id ?? ''));
}
