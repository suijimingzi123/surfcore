// SPDX-License-Identifier: MIT
// onebot12-client.js —— OneBot 12（候选标准）ports 适配（2026-12-21）
// 说明：OneBot 12 与 11 不同：
//   · HTTP：POST 到配置的地址（标准为 /），body 是 {action, params, echo}
//   · 动作名：get_self_info / send_message(detail_type)/ get_group_list ...
//   · 事件：{id,time,type:'message',detail_type:'group'|'private',...}
// 纯 Node；不读文件。

/** 归一化 OneBot 12 配置（config.onebot12；也允许直接传对象）。 */
export function resolveOneBot12Config(config = {}) {
  const src = (config.onebot12 && typeof config.onebot12 === 'object') ? config.onebot12 : (config || {});
  const httpUrl = String(src.httpUrl ?? src.baseUrl ?? src.endpoint ?? 'http://127.0.0.1:3000');
  const token = String(src.accessToken ?? src.token ?? src.authorization ?? '');
  const wsUrl = String(src.wsUrl ?? src.ws ?? 'ws://127.0.0.1:3001');
  return { httpUrl, token, wsUrl, source: 'onebot12' };
}

function asMessage(message) {
  if (Array.isArray(message)) return message;
  return [{ type: 'text', data: { text: String(message ?? '') } }];
}

export function createOneBot12Client({ httpUrl, token = '', fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const endpoint = String(httpUrl ?? '');
  if (!endpoint) throw new Error('onebot12: 缺少 httpUrl');
  let seq = 0;
  const call = async (action, params = {}) => {
    const echo = `ob12-${(++seq)}-${Date.now()}`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action, params, echo }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`OneBot12 HTTP ${res.status} ${action}`);
    const body = await res.json();
    if (body.status !== 'ok' || Number(body.retcode ?? 0) !== 0) {
      throw new Error(`OneBot12 ${action} 失败: retcode=${body.retcode} ${body.message ?? body.wording ?? ''}`);
    }
    return body.data;
  };
  return {
    call,
    getLoginInfo: () => call('get_self_info'),
    getGroupList: () => call('get_group_list'),
    getGroupMembers: (groupId) => call('get_group_member_list', { group_id: String(groupId) }),
    getFriendList: () => call('get_friend_list'),
    getFile: (fileId, type = 'url') => call('get_file', { file_id: String(fileId), type }),
    sendPrivateMessage: (userId, message) => call('send_message', { detail_type: 'private', user_id: String(userId), message: asMessage(message) }),
    sendGroupMessage: (groupId, message) => call('send_message', { detail_type: 'group', group_id: String(groupId), message: asMessage(message) }),
  };
}

/** OneBot 12 事件 → 内部标准 inbound。 */
export function normalizeOneBot12Event(raw = {}) {
  const self = raw.self || {};
  const detail = String(raw.detail_type ?? '');
  const channelId = detail === 'group' ? `group:${raw.group_id ?? ''}` : `private:${raw.user_id ?? raw.user_id ?? ''}`;
  const segments = Array.isArray(raw.message) ? raw.message : [];
  const text = segments.filter((s) => s?.type === 'text').map((s) => String(s?.data?.text ?? '')).join('');
  const atSelf = segments.some((s) => s?.type === 'mention' && String(s?.data?.user_id) === String(self.user_id ?? ''));
  const quoteSelf = segments.some((s) => s?.type === 'reply' && raw.quote_self === true);
  const media = segments.filter((s) => ['image', 'file', 'audio', 'video', 'record'].includes(String(s?.type)));
  return {
    platform: String(self.platform ?? 'onebot12'), channelId, senderId: String(raw.user_id ?? raw.sender?.user_id ?? ''),
    senderName: String(raw.sender?.nickname ?? raw.sender?.name ?? raw.user_id ?? ''), text, at: raw.time ? Number(raw.time) * 1000 : Date.now(),
    messageId: String(raw.message_id ?? raw.id ?? ''), atSelf, quoteSelf, media, raw,
  };
}

export function createOneBot12FromConfig(config = {}, opts = {}) {
  const c = resolveOneBot12Config(config);
  return createOneBot12Client({ httpUrl: c.httpUrl, token: c.token, fetchImpl: opts.fetchImpl });
}


/** OneBot12 事件 → OneBot11 风格事件（供 bridge 现有 handleIncoming 复用；字段只做够用的映射）。 */
export function onebot12EventToV11(raw = {}) {
  if (!raw || typeof raw !== 'object' || !raw.type) return null;
  const self = raw.self || {};
  const segs = Array.isArray(raw.message) ? raw.message : [];
  const v11 = [];
  let text = '';
  for (const seg of segs) {
    const type = String(seg?.type ?? '');
    const d = seg?.data ?? {};
    if (type === 'text') { const s = String(d.text ?? ''); v11.push({ type: 'text', data: { text: s } }); text += s; }
    else if (type === 'mention') v11.push({ type: 'at', data: { qq: String(d.user_id ?? '') } });
    else if (type === 'reply') v11.push({ type: 'reply', data: { id: String(d.message_id ?? '') } });
    else if (type === 'image') v11.push({ type: 'image', data: { file: String(d.file_id ?? d.file ?? ''), url: String(d.url ?? '') } });
    else v11.push({ type: type || 'unknown', data: { ...d } });
  }
  return {
    post_type: String(raw.type),
    message_type: raw.type === 'message' ? String(raw.detail_type ?? '') : undefined,
    sub_type: String(raw.sub_type ?? ''),
    message_id: raw.message_id ?? raw.id,
    self_id: self.user_id,
    group_id: raw.group_id,
    user_id: raw.user_id,
    time: Number(raw.time) || Math.floor(Date.now() / 1000),
    raw_message: String(raw.alt_message ?? text),
    message: v11,
    sender: { user_id: raw.user_id, nickname: raw.sender?.nickname ?? raw.sender?.user_name ?? raw.sender?.card ?? String(raw.user_id ?? '') },
    __ob12: raw,
  };
}