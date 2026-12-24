// SPDX-License-Identifier: MIT
// onebot-client.js —— 平台适配 ports 层（2026-12-21）
// 只认 OneBot v11 HTTP 协议，不认某家产品（SnowLuma/NapCat/Lagrange…）。
// 纯 Node；不读文件、不碰 Windows；配置由调用方传入。
//
// 阶段 1：先只提供协议客户端 + 配置兼容解析；不改现有桥接/工具行为。

/** 归一化一个 OneBot 端点配置（支持新名 onebot 与旧名 snowluma 兜底）。 */
export function resolveOneBotConfig(config = {}) {
  const primary = config.onebot && typeof config.onebot === 'object' ? config.onebot : null;
  const legacy = config.snowluma && typeof config.snowluma === 'object' ? config.snowluma : null;
  const src = primary ?? legacy ?? {};
  const httpUrl = String(src.httpUrl ?? src.baseUrl ?? src.endpoint ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const token = String(src.accessToken ?? src.token ?? src.authorization ?? '');
  const wsUrl = String(src.wsUrl ?? src.ws ?? 'ws://127.0.0.1:3001');
  const followDiscoveredEndpoint = src.followDiscoveredEndpoint !== false;
  return { httpUrl, token, wsUrl, followDiscoveredEndpoint, source: primary ? 'onebot' : (legacy ? 'snowluma' : 'default') };
}

/** 创建 OneBot 客户端（可注入 fetch，便于测试/将来换传输）。 */
export function createOneBotClient({ httpUrl, token = '', fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const base = String(httpUrl ?? '').replace(/\/+$/, '');
  if (!base) throw new Error('onebot: 缺少 httpUrl');
  const call = async (action, params = {}) => {
    const res = await fetchImpl(`${base}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const hint = res.status === 426 ? '；HTTP 426 通常表示地址指向了 WebSocket 端口，要填 HTTP 端口' : '';
      throw new Error(`OneBot HTTP ${res.status} ${action}${hint}`);
    }
    const body = await res.json();
    if (body.status !== 'ok' || Number(body.retcode ?? 0) !== 0) {
      throw new Error(`OneBot ${action} 失败: retcode=${body.retcode} ${body.wording ?? body.message ?? ''}`);
    }
    return body.data;
  };
  return {
    call,
    getLoginInfo: () => call('get_login_info'),
    getStatus: () => call('get_status'),
    sendPrivateMessage: (userId, message) => call('send_private_msg', { user_id: userId, message }),
    sendGroupMessage: (groupId, message) => call('send_group_msg', { group_id: groupId, message }),
    sendPoke: (userId) => call('send_poke', { user_id: userId }),
    getGroupList: () => call('get_group_list'),
    getGroupMembers: (groupId) => call('get_group_member_list', { group_id: Number(groupId) }),
    getGroupHistory: (groupId, { count = 20, seq } = {}) => call('get_group_msg_history', { group_id: Number(groupId), count, ...(seq !== undefined ? { message_seq: seq } : {}) }),
    getFriendList: () => call('get_friend_list'),
  };
}

/** 一步到位：从整份 config 创建客户端（新名优先、旧名兜底）。 */
export function createOneBotFromConfig(config, { fetchImpl } = {}) {
  const { httpUrl, token } = resolveOneBotConfig(config);
  return createOneBotClient({ httpUrl, token, fetchImpl });
}
