// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * context-budget.js —— 上下文预算闸（2026-12-14 重做）
 *
 * 主人纠正：**有权威严格要求的就硬限制，只有"猎奇的抽象派数据"（人格/兴趣/爱好）才软。**
 *
 * 硬依据（不软）：
 *   · 工作记忆容量 ≈ 4 个组块 —— Cowan 2001, "The magical number 4 in short-term memory"
 *     www.cambridge.org/core/journals/behavioral-and-brain-sciences/article/magical-number-4-in-shortterm-memory-a-reconsideration-of-mental-storage-capacity/44023F1147D4A1D44BDC0AD226838496
 *   · 遗忘曲线是幂律（单幂指数 a≈0.523；双幂在 1 天处转折）—— PLOS ONE 2015 复现
 *     journals.plos.org/plosone/article?id=10.1371/journal.pone.0120644
 *   · 间隔复习/提取练习有效（间隔安排有明确优势）—— 课堂情境元分析
 *     www.fachportal-paedagogik.de/literatur/vollanzeige.html?FId=eric_ej1523570
 *
 * 软的部分（可弹性 1.5 倍）：
 *   · 人格 / 兴趣 / 爱好 / 口味这类"抽象派"数据——没有权威硬上限，允许宽区间
 *
 * 结果：
 *   · 工作记忆**硬上限 4 条**（超了直接裁，不商量）
 *   · 语义事实**硬预算**（不弹性）
 *   · 人格/兴趣**软预算**（可到 1.5 倍）
 *   · 全局仍有硬上限兜底，绝不爆
 */

/** 工作记忆硬上限：Cowan 2001（4 个组块）。**不许软**。 */
export const WM_HARD_ITEMS = 4;

/** 语义事实硬预算（字）。事实是"硬"数据，不弹性。 */
export const SEMANTIC_HARD_CHARS = 150;

/** 软预算（只有人格/兴趣这类用）：可到 1.5 倍。 */
export const SOFT_CHARS = 160;
export const SOFT_STRETCH = 1.5;

/** 全局硬上限：防爆兜底（工程值，不是学术值）。 */
export const GLOBAL_HARD = 600;

/** 场景 → 激活哪些分区。 */
export const SCENE_REGIONS = {
  chat: ['wm', 'em', 'sm', 'so', 'persona'],
  game: ['wm', 'em', 'pm'],
  bili: ['wm', 'em', 'sm'],
  default: ['wm', 'em', 'sm'],
};

const clip = (s, n) => (String(s ?? '').length <= n ? String(s ?? '') : String(s ?? '').slice(0, Math.max(1, n - 1)) + '…');

/**
 * @param {{scene?:string, blocks?:Array<{region:string,text:string,soft?:boolean,items?:number}>}} input
 */
export function planContext(input = {}) {
  const scene = SCENE_REGIONS[input.scene] ? input.scene : 'default';
  const allowed = new Set(SCENE_REGIONS[scene]);
  const warnings = [];
  const dropped = [];

  let blocks = (Array.isArray(input.blocks) ? input.blocks : [])
    .filter((b) => b && b.text && allowed.has(b.region));

  // 1) 工作记忆：**硬上限 4 条**（Cowan 2001）
  const wm = blocks.filter((b) => b.region === 'wm');
  if (wm.length > WM_HARD_ITEMS) {
    const keep = wm.slice(0, WM_HARD_ITEMS);
    const dropCount = wm.length - WM_HARD_ITEMS;
    blocks = blocks.filter((b) => b.region !== 'wm').concat(keep);
    warnings.push(`工作记忆超过硬上限 ${WM_HARD_ITEMS} 条，已裁掉 ${dropCount} 条（Cowan 2001）`);
    dropped.push('wm');
  }

  // 2) 逐块预算：事实硬、人格/兴趣软
  const out = [];
  let usedSoft = 0;
  for (const b of blocks) {
    if (b.region === 'sm' && !b.soft) {
      // 语义事实：硬预算，不弹性
      const text = b.text.length > SEMANTIC_HARD_CHARS ? clip(b.text, SEMANTIC_HARD_CHARS) : b.text;
      if (text.length < b.text.length) warnings.push('语义事实超硬预算，已裁剪（不弹性）');
      out.push({ ...b, text });
    } else {
      // 人格/兴趣等软数据：允许 1.5 倍
      const limit = Math.round(SOFT_CHARS * SOFT_STRETCH);
      const remain = Math.max(0, limit - usedSoft);
      if (remain <= 20) { dropped.push(b.region); continue; }
      const text = b.text.length > remain ? clip(b.text, remain) : b.text;
      if (text.length < b.text.length) warnings.push(`${b.region}: 软预算已裁剪（可弹性 ${SOFT_STRETCH} 倍）`);
      usedSoft += text.length;
      out.push({ ...b, text });
    }
  }

  // 3) 全局硬上限兜底（按最终字符串算，含分隔符）
  let text = out.map((b) => b.text.trim()).filter(Boolean).join('\n\n');
  if (text.length > GLOBAL_HARD) {
    warnings.push(`总字数 ${text.length} 超过全局硬上限 ${GLOBAL_HARD}，已裁剪`);
    text = clip(text, GLOBAL_HARD);
  }

  return {
    text,
    chars: text.length,
    regions: [...new Set(out.map((b) => b.region))],
    warnings,
    dropped: [...new Set(dropped)],
  };
}
