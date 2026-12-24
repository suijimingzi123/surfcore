// SPDX-License-Identifier: MIT
// salience-recipe.js —— “小基础能力 + 配方”的最小试点（2026-12-23）
//
// 思路来自主人的设想：少量基础基因（feature genes）通过不同组合形成行为。
// 这里只做注意力打分的显性特征；不引入随机变异/自改写。
//
// 设计约束：
//   · 默认行为必须与旧 attention.salienceOf() 完全一致（分数、理由顺序）
//   · 每个基因 = 一个小纯函数 + 重量 + 依据/版本元数据
//   · 配方只引用基因 id，可覆盖 weight；新增特征/调权不用改整个打分函数
//   · 紧凑是常态；配方直接执行，不做运行时解压

export const SALIENCE_GENES = {
  at: {
    id: 'at', version: 1, label: '@/引用', weight: 50,
    why: '显性突显：被直接点名/引用（突显网络，Corbetta & Shulman 2002）',
    match: (item) => (item?.atSelf || item?.quoteSelf ? '@/引用' : null),
  },
  direct: {
    id: 'direct', version: 1, label: '直接对话', weight: 25,
    why: '直接对话（私聊/主人）比环境消息更靠前',
    match: (item) => (item?.isDirect ? '直接对话' : null),
  },
  keyword: {
    id: 'keyword', version: 1, label: '关键词', weight: 40,
    why: '她自己设置/消息携带的关键词（前注意层显性线索）',
    match: (item, { prefs = {} } = {}) => {
      const text = String(item?.text ?? '');
      for (const kw of [...(prefs.keywords ?? []), ...(item?.keywords ?? [])]) {
        if (kw && text.includes(kw)) return '关键词:' + kw;
      }
      return null;
    },
  },
  sender: {
    id: 'sender', version: 1, label: '重要的人', weight: 35,
    why: '来源/发信人权重（自上而下的注意偏向）',
    match: (item, { prefs = {} } = {}) => (
      item?.senderId && (prefs.importantSenders ?? []).includes(String(item.senderId)) ? '重要的人' : null
    ),
  },
  question: {
    id: 'question', version: 1, label: '提问', weight: 8,
    why: '问句稍微更容易值得看（信息气味/交互线索）',
    match: (item) => (/[?？]\s*$/.test(String(item?.text ?? '')) ? '提问' : null),
  },
  safety: {
    id: 'safety', version: 1, label: '安全词', weight: 30,
    why: '安全类漏报代价高（信号检测：误报便宜、漏报贵）',
    match: (item) => (/(安全|紧急|诈骗|报警|密码|验证码)/.test(String(item?.text ?? '')) ? '安全词' : null),
  },
  todo: {
    id: 'todo', version: 1, label: '待办线索', weight: 12,
    why: '可能包含承诺/期限的线索（前瞻记忆）',
    match: (item) => (/(提醒我|记得|别忘了|期限|截至|几点)/.test(String(item?.text ?? '')) ? '待办线索' : null),
  },
};

/** 默认配方：顺序与旧 salienceOf 的理由顺序一致。 */
export const SALIENCE_DEFAULT_RECIPE = ['at', 'direct', 'keyword', 'sender', 'question', 'safety', 'todo'];

/** 直接执行配方（紧凑常态；不做压缩/解压）。 */
export function scoreSalience(item, { prefs = {}, recipe = SALIENCE_DEFAULT_RECIPE } = {}) {
  let score = 0;
  const reasons = [];
  for (const entry of recipe) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    const gene = SALIENCE_GENES[id];
    if (!gene) continue;
    const weight = (typeof entry === 'object' && entry && typeof entry.weight === 'number') ? entry.weight : gene.weight;
    const reason = gene.match(item, { prefs });
    if (reason) { score += weight; reasons.push(reason); }
  }
  return { score, reasons };
}

/** 给文档/工具看：基因清单（不含函数）。 */
export function listSalienceGenes() {
  return Object.values(SALIENCE_GENES).map((g) => ({ id: g.id, version: g.version, label: g.label, weight: g.weight, why: g.why }));
}
