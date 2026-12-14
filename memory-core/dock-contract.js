// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * dock-contract.js —— 浮窗的通用数据契约（2026-12-13）
 *
 * 主人提醒的"通用性"：浮窗不能写死"记忆系统"。
 * 任何模块（记忆 / B站 / 方舟 / 别人的插件）想往浮窗上挂东西，
 * 只要按这个形状给数据，**桌面窗和网页详情页都不需要改**。
 *
 * 形状：
 *   {
 *     title: '记忆系统',            // 卡片标题
 *     rows:  [{ label: '桥接', value: '在线' }, ...],   // 数值行
 *     links: [{ name: 'QQ 桥接', ok: true, detail: '正常' }, ...], // 连接清单
 *     at: '2026-12-13T...',        // 数据时间（可选）
 *   }
 *
 * 校验规则（宁可不显示，也不显示错的东西）：
 *   · rows/links 必须是数组，每项至少要有 label/name
 *   · 超长字符串截断，避免别人塞一坨进来撑爆面板
 *   · 数量上限 12 行 / 16 条连接
 */

export const DOCK_LIMITS = Object.freeze({ rows: 12, links: 16, labelChars: 24, valueChars: 40, nameChars: 24, detailChars: 40 });

const clip = (v, max) => {
  const s = String(v ?? '').trim();
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
};

/** 校验并规整一份浮窗数据；不合格直接抛错（失败可见，不静默显示半截）。 */
export function normalizeDockPayload(input = {}) {
  if (!input || typeof input !== 'object') throw new Error('dock payload 必须是对象');
  const title = clip(input.title || '状态', DOCK_LIMITS.labelChars + 8);
  const rowsIn = Array.isArray(input.rows) ? input.rows : [];
  const linksIn = Array.isArray(input.links) ? input.links : [];

  const rows = rowsIn.slice(0, DOCK_LIMITS.rows).map((row, i) => {
    if (!row || typeof row !== 'object') throw new Error(`rows[${i}] 必须是对象`);
    const label = clip(row.label, DOCK_LIMITS.labelChars);
    if (!label) throw new Error(`rows[${i}] 缺少 label`);
    return { label, value: clip(row.value, DOCK_LIMITS.valueChars) || '—' };
  });

  const links = linksIn.slice(0, DOCK_LIMITS.links).map((link, i) => {
    if (!link || typeof link !== 'object') throw new Error(`links[${i}] 必须是对象`);
    const name = clip(link.name, DOCK_LIMITS.nameChars);
    if (!name) throw new Error(`links[${i}] 缺少 name`);
    const ok = link.ok === true;
    return { name, ok, detail: clip(link.detail, DOCK_LIMITS.detailChars) || (ok ? '正常' : '故障') };
  });

  // extra：数据源自己的原始字段（例如详情页要打码显示的端口/地址）。
  // 契约不校验它，但**必须原样带出去**——2026-12-13 就因为丢了它，详情页四宫格全是 0。
  const extra = (input.extra && typeof input.extra === 'object') ? input.extra : undefined;

  return {
    ok: true,          // 2026-12-13：前端靠这个判断"拿到了有效数据"；漏了会被当成接口失败
    title,
    rows,
    links,
    at: typeof input.at === 'string' && input.at ? input.at : new Date().toISOString(),
    ...(extra ? { extra } : {}),
  };
}

/** 给调用方用的便捷构造：只给 rows/links，标题走默认。 */
export function buildDockPayload({ title = '状态', rows = [], links = [], at } = {}) {
  return normalizeDockPayload({ title, rows, links, at });
}
