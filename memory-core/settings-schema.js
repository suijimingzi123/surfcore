// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * settings-schema.js —— 配置开关的"唯一真相"（2026-12-13，可塑性地基）
 *
 * 为什么要它（主人要求）："把功能开关介绍清楚" + "可塑性：让别人自己造开关"。
 * 现在的毛病是：开关散在两个 JSON、说明散在聊天记录、界面文案又抄一遍 → 三处会不一致
 * （已经出现过：layered.scene 仓库是 game、真正生效是 auto）。
 *
 * 从今往后：
 *   · 每个开关在这里登记一次：键、类型、默认值、一句话说明、关掉会怎样
 *   · 界面/文档/检查脚本都从这里读，不再各写一遍
 *   · 别人要加开关：往 SCHEMA 里加一条，再在代码里读它（addSwitch 有校验）
 *
 * 纯数据 + 纯函数，不依赖任何运行时。
 */

/** 开关定义。字段含义见文件末尾注释。 */
export const SCHEMA = [
  // ── 记忆 ────────────────────────────────────────────────
  {
    key: 'memoryCard.enabled', file: 'plugin', type: 'boolean', default: true,
    label: '记忆总开关', desc: '她会不会往记忆卡里写东西、以及要不要注入记忆。',
    off: '不再记录新的，也不再带记忆说话——会显得记不住事。',
  },
  {
    key: 'memoryCard.layered.enabled', file: 'plugin', type: 'boolean', default: true,
    label: '分层注入', desc: '每次只注入"索引 + 命中 + 近期"三段，而不是整本记忆。',
    off: '回退成整块注入，字数从两百多涨到几千，每轮都更贵。',
  },
  {
    key: 'memoryCard.layered.scene', file: 'plugin', type: 'enum', options: ['auto', 'game', 'chat'], default: 'auto',
    label: '场景判定', desc: 'auto=自己判断当前是聊天还是打游戏；固定则永远按那一套给。',
    off: '固定成 game 时，聊天也会优先摆游戏技能，容易串味。',
  },
  {
    key: 'memoryCard.layered.provider', file: 'code', type: 'enum', options: ['layered', 'legacy'], default: 'legacy',
    label: '记忆实现', desc: 'layered=新的分层实现；legacy=老的整块实现。',
    off: '不影响老配置；显式设成 layered 才会启用新实现。',
  },
  {
    key: 'memoryCard.autoCompact', file: 'plugin', type: 'boolean', default: true,
    label: '自动压缩', desc: '记忆卡超过上限时自动压到安全线以内。',
    off: '卡会一路涨到上限，然后只告警不压缩。',
  },
  {
    key: 'memoryCard.includeQqInBili', file: 'plugin', type: 'boolean', default: false,
    label: 'QQ 记忆进 B站', desc: 'B站 侧能不能看到 QQ 的记忆。',
    off: '默认关（隐私）。打开等于把 QQ 私聊内容带进 B站 提示词。',
  },
  {
    key: 'memory.qqToBili.enabled', file: 'plugin', type: 'boolean', default: false,
    label: 'QQ→B站 同步', desc: '把 QQ 记忆同步进 B站 记忆。',
    off: '默认关。打开属于跨平台共享，需谨慎。',
  },
  {
    key: 'memory.privacy.blockPrivateMessages', file: 'plugin', type: 'boolean', default: true,
    label: '脱敏：私信', desc: '私聊内容不进记忆。',
    off: '私聊会被记进去。',
  },
  {
    key: 'memory.privacy.blockSecrets', file: 'plugin', type: 'boolean', default: true,
    label: '脱敏：密钥', desc: 'token/密码/密钥不进记忆。',
    off: '密钥可能被写进记忆文件。⭐ 不建议关。',
  },
  {
    key: 'memory.privacy.blockPii', file: 'plugin', type: 'boolean', default: true,
    label: '脱敏：身份信息', desc: '手机号/身份证/银行卡不进记忆。',
    off: '个人信息可能落盘。⭐ 不建议关。',
  },
  {
    key: 'memory.privacy.blockContact', file: 'plugin', type: 'boolean', default: true,
    label: '脱敏：联系方式', desc: 'QQ 号/邮箱/地址不进记忆。',
    off: '联系方式可能落盘。',
  },

  // ── 社交 / QQ ────────────────────────────────────────────
  {
    key: 'platforms.start.qq', file: 'plugin', type: 'boolean', default: true,
    label: '启动时拉起 QQ', desc: 'DSH 启动时自动把 QQ 桥接拉起来。',
    off: 'DSH 起来后 QQ 不会自动上线，要手动点「启动 QQ」。',
  },
  {
    key: 'socialV2.enabled', file: 'config', type: 'boolean', default: true,
    label: '二代仿真模式', desc: '她用工具自主决定看不看、回不回、何时潜水。',
    off: '回退一代：文本自动转发，她不能自己决定节奏。',
  },
  {
    key: 'socialV2.tokenGuard.enabled', file: 'config', type: 'boolean', default: true,
    label: '防刷 token', desc: '连续被鱼刷、重复唤醒时自动降耗。',
    off: '可能被刷爆额度。',
  },
  {
    key: 'fishGuard.enabled', file: 'config', type: 'boolean', default: true,
    label: '鱼群保护', desc: '防止一堆同名"肥鱼"号刷屏。',
    off: '会被同名号淹没。',
  },
  {
    key: 'slang.enabled', file: 'config', type: 'boolean', default: true,
    label: '黑话学习', desc: '遇到不认识的梗会记下来、问管理员确认。',
    off: '不再学新词，遇到梗只能干瞪眼。',
  },
  {
    key: 'socialV2.closure.enabled', file: 'config', type: 'boolean', default: true,
    label: '自然收尾', desc: '话题聊完时她自己收住，不再硬接。',
    off: '她不会主动结束对话，容易尬聊。',
  },

  // ── B站 ─────────────────────────────────────────────────
  {
    key: 'platforms.start.bili', file: 'plugin', type: 'boolean', default: true,
    label: '启动时拉起 B站', desc: 'DSH 启动时自动拉起 B站 调度。',
    off: 'B站 不再冲浪。',
  },
  {
    key: 'biliBridge.memory.enabled', file: 'config', type: 'boolean', default: true,
    label: 'B站记忆', desc: '把看过的东西记进 B站 侧记忆。',
    off: '记不住看过什么。',
  },
  {
    key: 'biliBridge.dynamics.enabled', file: 'config', type: 'boolean', default: true,
    label: '追动态', desc: '主动看关注的 UP 有没有新动态。',
    off: '只被动看推荐。',
  },

  // ── 游戏 ─────────────────────────────────────────────────
  {
    key: 'control.mouseEnabled', file: 'config', type: 'boolean', default: true,
    label: '控制鼠标键盘', desc: '允许她真的操作电脑（玩游戏必需）。',
    off: '她只能看不能动。',
  },
  {
    key: 'control.gameAuto', file: 'config', type: 'boolean', default: true,
    label: '自动战斗', desc: '允许她自己放干员、开技能。',
    off: '只能看着，需要主人手动操作。',
  },
  {
    key: 'control.gameCard', file: 'config', type: 'boolean', default: true,
    label: '游戏记忆', desc: '方舟经验单独记一份（独立遗忘）。',
    off: '方舟经验不积累，每次像新手。',
  },
];

/** 明确的"废弃"键：留着无害，但会让人以为还能开。 */
export const DEPRECATED = [
  { key: 'vectorMemory.enabled', file: 'plugin', reason: '向量记忆已删除（2026-12-13），该字段不再生效' },
];

export const FILES = Object.freeze({ config: 'config.json', plugin: '~/.dsh/surfcore/config.json', code: '代码默认' });

/** 从对象里按点路径取值。 */
export function readPath(obj, key) {
  let cur = obj;
  for (const part of String(key).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

/**
 * 把 schema 与实际配置合起来，得到"每个开关现在是什么值、从哪来"。
 * @returns {Array<{key,label,desc,off,type,default,value,source,overridden}>}
 */
export function resolveSwitches(configs = {}) {
  return SCHEMA.map((s) => {
    const raw = readPath(configs[s.file === 'plugin' ? 'plugin' : 'config'] ?? {}, s.key);
    const has = raw !== undefined;
    const value = has ? raw : s.default;
    return {
      key: s.key,
      label: s.label,
      desc: s.desc,
      off: s.off,
      type: s.type,
      options: s.options ?? null,
      default: s.default,
      value,
      source: has ? FILES[s.file] ?? s.file : '默认值',
      overridden: has && String(value) !== String(s.default),
    };
  });
}

/** 校验：类型对不对、枚举值合不合法、有没有用了废弃键。 */
export function auditSwitches(configs = {}) {
  const problems = [];
  for (const s of SCHEMA) {
    const raw = readPath(configs[s.file === 'plugin' ? 'plugin' : 'config'] ?? {}, s.key);
    if (raw === undefined) continue;
    if (s.type === 'boolean' && typeof raw !== 'boolean') {
      problems.push({ key: s.key, level: 'error', message: `应为布尔值，实际是 ${typeof raw}` });
    }
    if (s.type === 'enum' && !(s.options ?? []).includes(String(raw))) {
      problems.push({ key: s.key, level: 'error', message: `应为 ${s.options.join('/')}，实际是 ${raw}` });
    }
  }
  for (const d of DEPRECATED) {
    const raw = readPath(configs[d.file === 'plugin' ? 'plugin' : 'config'] ?? {}, d.key);
    if (raw !== undefined) problems.push({ key: d.key, level: 'warn', message: `废弃：${d.reason}` });
  }
  return problems;
}

/**
 * 给别人加开关用的：校验一条新定义（可塑性：别人自己造开关时必须合格）。
 * 不合格直接抛错，避免"加了但界面读不出来"。
 */
export function assertSwitch(def) {
  if (!def || typeof def !== 'object') throw new Error('开关定义必须是对象');
  for (const f of ['key', 'label', 'desc', 'type']) {
    if (!def[f]) throw new Error(`开关缺少字段 ${f}`);
  }
  if (!['boolean', 'enum', 'number', 'string'].includes(def.type)) {
    throw new Error(`开关 ${def.key} 的 type 不合法：${def.type}`);
  }
  if (def.type === 'enum' && (!Array.isArray(def.options) || !def.options.length)) {
    throw new Error(`枚举开关 ${def.key} 必须给 options`);
  }
  if (!('default' in def)) throw new Error(`开关 ${def.key} 必须给 default`);
  if (def.type === 'enum' && !def.options.includes(String(def.default))) {
    throw new Error(`开关 ${def.key} 的 default 不在 options 里`);
  }
  if (!def.off) throw new Error(`开关 ${def.key} 必须写清"关掉会怎样"（off 字段）`);
  return def;
}
