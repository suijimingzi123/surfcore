// SPDX-License-Identifier: MIT
// adapter-registry.js —— 协议适配器注册表（平台 ports 层，2026-12-21）
// 目标：OneBot11 只是第一个 adapter；以后 OneBot12 / Milky / 别的协议按同一形状注册即可。
// 纯 Node，无 IO，可注入。
//
// adapter 形状：
// {
//   resolveConfig(config) -> { httpUrl?, wsUrl?, token?, ... }   // 协议自己的配置归一化
//   createClient(config, opts) -> { call?, sendPrivateMessage?, sendGroupMessage?, ... }
//   normalizeEvent(raw) -> 标准 inbound（可选；没有时调用方用原始事件）
//   capabilities: string[]
// }

import { resolveOneBotConfig, createOneBotClient } from './onebot-client.js';
import { resolveOneBot12Config, createOneBot12Client, normalizeOneBot12Event } from './onebot12-client.js';

const ADAPTERS = new Map();

export function registerAdapter(id, definition) {
  const key = String(id || '').toLowerCase();
  if (!key) throw new Error('adapter id 不能为空');
  if (!definition || typeof definition !== 'object') throw new Error('adapter 定义必须是对象');
  ADAPTERS.set(key, definition);
  return key;
}

export function getAdapter(id) {
  const key = String(id || '').toLowerCase();
  const a = ADAPTERS.get(key);
  if (!a) throw new Error(`未知协议适配器 ${key}（已有：${[...ADAPTERS.keys()].join(', ')}）`);
  return a;
}

export function listAdapters() {
  return [...ADAPTERS.entries()].map(([id, a]) => ({ id, capabilities: a.capabilities ?? [] }));
}

/** 从配置推断要用哪个 adapter。显式指定 > onebot/snowluma 默认 onebot11。 */
export function adapterIdForConfig(config = {}) {
  const explicit = config.adapter || config.platformProtocol || config.onebot?.protocol || config.snowluma?.protocol || config.onebot12?.protocol;
  if (explicit) return String(explicit).toLowerCase();
  // 只有显式指定（config.adapter / protocol）才用 OneBot12；避免有 onebot12 配置时误把工具的动作名发错协议
  if (config.onebot || config.snowluma || config.qq) return 'onebot11';
  return 'onebot11';
}

export function resolveAdapterConfig(config = {}) {
  return getAdapter(adapterIdForConfig(config)).resolveConfig(config);
}

export function createAdapterClient(config = {}, opts = {}) {
  return getAdapter(adapterIdForConfig(config)).createClient(config, opts);
}

export function normalizeAdapterEvent(configOrId, raw) {
  const id = typeof configOrId === 'string' ? configOrId : adapterIdForConfig(configOrId);
  const a = getAdapter(id);
  return typeof a.normalizeEvent === 'function' ? a.normalizeEvent(raw) : raw;
}

// ── 内置：OneBot v11（当前主实现）────────────────────────────────
registerAdapter('onebot11', {
  capabilities: ['http-actions', 'ws-events', 'groups', 'private', 'poke', 'history'],
  resolveConfig: (config = {}) => resolveOneBotConfig(config),
  createClient: (config = {}, opts = {}) => {
    const c = resolveOneBotConfig(config);
    return createOneBotClient({ httpUrl: c.httpUrl, token: c.token, fetchImpl: opts.fetchImpl });
  },
});

// ── 内置：OneBot 12（候选标准）────────────────────────────────────
registerAdapter('onebot12', {
  capabilities: ['http-actions', 'ws-events', 'groups', 'private'],
  resolveConfig: (config = {}) => resolveOneBot12Config(config),
  createClient: (config = {}, opts = {}) => {
    const c = resolveOneBot12Config(config);
    return createOneBot12Client({ httpUrl: c.httpUrl, token: c.token, fetchImpl: opts.fetchImpl });
  },
  normalizeEvent: normalizeOneBot12Event,
});


// ── OneBot12 兼容层：把旧的 OneBot11 风格动作名映射到 OneBot12 标准动作 ──
// 仅用于少量读取工具：登录信息/状态/群列表/群成员。OneBot12 标准没有历史消息与 get_status 动作。
const LEGACY_ON_ONEBOT12 = {
  get_login_info: {
    action: 'get_self_info',
    map: (d) => ({ ...(d || {}), nickname: d?.user_name ?? d?.nickname ?? '', user_id: d?.user_id }),
  },
  get_status: {
    action: 'get_self_info',
    map: (d) => ({ online: Boolean(d?.user_id), good: Boolean(d?.user_id) }),
  },
  get_group_list: { action: 'get_group_list' },
  get_group_member_list: {
    action: 'get_group_member_list',
    params: (p) => ({ ...p, group_id: String(p?.group_id ?? '') }),
    map: (d) => (Array.isArray(d) ? d : []).map((m) => ({
      user_id: m?.user_id,
      nickname: m?.user_name ?? m?.nickname ?? '',
      card: m?.user_displayname ?? m?.card ?? '',
    })),
  },
};

export async function callLegacyActionOnOneBot12(client, action, params = {}) {
  const spec = LEGACY_ON_ONEBOT12[action];
  if (!spec) throw new Error('OneBot12 暂不支持动作 ' + action + '（标准无此动作）');
  const p = spec.params ? spec.params(params) : params;
  const data = await client.call(spec.action, p);
  return spec.map ? spec.map(data) : data;
}
