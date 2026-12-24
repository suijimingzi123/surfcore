// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * region.js —— 脑区级分区（2026-12-14）
 *
 * 之前是"标签级"（layer/scene/domain 打在同一堆记录上，一套衰减、一个预算）。
 * 这里是**脑区级**：每个区有自己的衰减规则、注入预算、写入判定。
 *
 *   工作记忆 wm   当前对话里的几件事      分钟~小时级，容量小
 *   情景记忆 em   "哪天发生了什么"        按时间衰减
 *   语义记忆 sm   "她喜欢什么/生日"        **不衰减**，只收手动标注/高置信句式
 *   程序性记忆 pm "怎么做"（技能）        **不衰减**，越用越牢
 *   社交记忆 so   关系（独立文件，relationship.js）
 *
 * 存储仍是同一个文件（1.0 兼容），但每条记录有 region 字段；
 * 后续可平滑拆成每区一个文件（工作区的事）。
 */

export const REGIONS = {
  wm: { id: 'wm', label: '工作记忆', decay: 'fast', quotaChars: 120, priority: 0 },
  em: { id: 'em', label: '情景记忆', decay: 'slow', quotaChars: 110, priority: 1 },
  sm: { id: 'sm', label: '语义记忆', decay: 'none', quotaChars: 130, priority: 1 },
  pm: { id: 'pm', label: '程序性记忆', decay: 'none', quotaChars: 90, priority: 2 },
  so: { id: 'so', label: '社交记忆', decay: 'relation', quotaChars: 140, priority: 2 },
  // ── 预留新区间（2026-12-17 主人：先建框架、打标签，慢慢补）──────────
  // enabled:false / inject:false：暂不参与注入/衰减，只做标签与存放；做好设计后再开。
  prospective: { id: 'prospective', label: '前瞻记忆', decay: 'scheduled', quotaChars: 0, priority: 2, enabled: false, inject: false, tags: ['承诺', '待办', '到期'] },
  lessons: { id: 'lessons', label: '教训记忆', decay: 'slow', quotaChars: 0, priority: 2, enabled: true, inject: false, tags: ['失败', '踩坑', '修复'] },
  metamemory: { id: 'metamemory', label: '元记忆', decay: 'none', quotaChars: 0, priority: 2, enabled: true, inject: false, tags: ['来源', '置信度', '否证'] },
  affect: { id: 'affect', label: '心境', decay: 'fast', quotaChars: 0, priority: 1, enabled: true, inject: false, tags: ['情绪', '饱足'] },
  autobio: { id: 'autobio', label: '自传体', decay: 'none', quotaChars: 0, priority: 1, enabled: true, inject: false, tags: ['里程碑', '初识'] },
};

/** 极窄硬句式（B 方案）：只有这些 + 手动标注才进语义区，别的宁可进情景（会衰减）。
 * 依据：自我参照效应（Rogers, Kuiper & Kirker 1977, JPSP 35(9):677）——
 * "关于自己的属性/偏好"记得最牢，所以只收"关于人的属性陈述"，不收泛泛聊天。
 */
export const HARD_FACT_RE = /(生日是|住在.{0,8}(楼|城|小区|附近|市|县)|忌口|养了.{1,6}(猫|狗|鱼|鸟)|名字叫|不吃(香菜|辣|葱|蒜|牛肉|猪肉))/;

/** 这条记录是否够格进"语义记忆"（不衰减区）。 */
export function isSemanticCandidate(record) {
  const text = String(record?.text ?? '').trim();
  if (!text) return false;
  if (record?.manual === true) return true;                  // 2026-12-14：只有**手动标注**才算；pinned 单独不算（否则把闲聊钉成事实）
  // 只认极窄硬句式（B 方案）；kind=fact 但句式不硬的一律不算
  if (HARD_FACT_RE.test(text) && text.length <= 48) return true;
  return false;
}

/** 推断记录属于哪个脑区。 */
export function inferRegion(record) {
  const given = String(record?.region ?? '').trim();
  if (REGIONS[given]) return given;
  if (record?.layer === 'skill') return 'pm';
  if (isSemanticCandidate(record)) return 'sm';
  if (record?.kind === 'fact') return 'em';   // 普通"事实"标签但不够硬 → 进情景（会衰减）
  // 刚发生的（1 小时内）算工作记忆
  const t = Date.parse(String(record?.lastSeenAt ?? record?.createdAt ?? ''));
  if (Number.isFinite(t) && Date.now() - t < 3_600_000) return 'wm';
  return 'em';
}

/** 该区的衰减配置（给 strength/knife 用）。 */
export function regionEnabled(id) { return REGIONS[id]?.enabled !== false; }

/** 预留新区间 id 列表（框架期，慢补）。 */
export const NEW_REGION_IDS = ['prospective', 'lessons', 'metamemory', 'affect', 'autobio'];

export function regionDecay(region) {
  const r = REGIONS[region] ?? REGIONS.em;
  return r.decay;
}

/** 该区的注入预算。 */
export function regionQuota(region) {
  return (REGIONS[region] ?? REGIONS.em).quotaChars;
}

/** 给一条记录补 region（回填/新记录都能用）。 */
export function withRegion(record) {
  const region = inferRegion(record);
  return { ...record, region };
}

/** 分区统计（调试/报告）。 */
export function regionStats(records) {
  const out = {};
  for (const r of records ?? []) {
    const k = r.region ?? inferRegion(r);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
