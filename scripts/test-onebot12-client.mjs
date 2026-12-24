// SPDX-License-Identifier: MIT
// OneBot 12 适配器 + 注册表（2026-12-21）
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resolveOneBot12Config, createOneBot12Client, normalizeOneBot12Event, onebot12EventToV11 } = await import(`file:///${path.join(REPO, 'src', 'platform', 'onebot12-client.js').replace(/\\/g, '/')}`);
const R = await import(`file:///${path.join(REPO, 'src', 'platform', 'adapter-registry.js').replace(/\\/g, '/')}`);

// ① 配置与注册表
assert.equal(resolveOneBot12Config({ onebot12: { httpUrl: 'http://x/', token: 't' } }).httpUrl, 'http://x/');
assert.equal(R.adapterIdForConfig({ onebot12: { httpUrl: 'x' } }), 'onebot11', '未显式指定时仍默认 onebot11');
assert.equal(R.adapterIdForConfig({ adapter: 'onebot12', onebot12: { httpUrl: 'x' } }), 'onebot12');
assert.equal(R.adapterIdForConfig({ onebot12: { protocol: 'onebot11' } }), 'onebot11');
assert.ok(R.listAdapters().some((a) => a.id === 'onebot12'));

// ② 假 OneBot12 HTTP 服务（POST /，body 是 {action, params, echo}）
const seen = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const j = JSON.parse(body || '{}');
    seen.push({ url: req.url, auth: req.headers.authorization || '', body: j });
    res.setHeader('content-type', 'application/json');
    if (j.action === 'get_self_info') return res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: '999', username: 'Bot' }, message: '' }));
    if (j.action === 'send_message') return res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: 'm1' }, message: '' }));
    return res.end(JSON.stringify({ status: 'failed', retcode: 100, data: null, message: 'unknown action' }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const endpoint = `http://127.0.0.1:${server.address().port}`;
try {
  const c = R.createAdapterClient({ adapter: 'onebot12', onebot12: { httpUrl: endpoint, token: 't12' } }, { fetchImpl: fetch });
  assert.equal((await c.getLoginInfo()).user_id, '999');
  assert.equal(seen.at(-1).body.action, 'get_self_info');
  assert.ok(seen.at(-1).body.echo, '应带 echo');
  assert.equal(seen.at(-1).auth, 'Bearer t12');
  await c.sendGroupMessage(100, 'hello');
  const p = seen.at(-1).body.params;
  assert.equal(seen.at(-1).body.action, 'send_message');
  assert.equal(p.detail_type, 'group');
  assert.equal(p.group_id, '100');
  assert.deepEqual(p.message, [{ type: 'text', data: { text: 'hello' } }]);
  await assert.rejects(() => c.call('nope'), /retcode=100/);
  assert.throws(() => createOneBot12Client({ httpUrl: '' }), /缺少 httpUrl/);

  // ③ 事件归一化
  const ev = R.normalizeAdapterEvent('onebot12', {
    id: 'e1', time: 1700000000, type: 'message', detail_type: 'group', group_id: '100', user_id: '200', message_id: 'm1',
    message: [{ type: 'text', data: { text: 'hi ' } }, { type: 'mention', data: { user_id: '999' } }, { type: 'text', data: { text: 'there' } }],
    sender: { nickname: 'qa' }, self: { platform: 'qq', user_id: '999' },
  });
  assert.equal(ev.platform, 'qq');
  assert.equal(ev.channelId, 'group:100');
  assert.equal(ev.senderId, '200');
  assert.equal(ev.senderName, 'qa');
  assert.equal(ev.text, 'hi there');
  assert.equal(ev.messageId, 'm1');
  assert.equal(ev.atSelf, true);
} finally {
  server.close();
}
// ④ OneBot12 兼容层（旧 OneBot11 动作名 → OneBot12）
const calls = [];
const fakeClient = { call: async (action, params) => { calls.push({ action, params });
  if (action === 'get_self_info') return { user_id: '999', user_name: 'BotName' };
  if (action === 'get_group_member_list') return [{ user_id: '1', user_name: '小明', user_displayname: '群名片' }];
  return {};
} };
assert.deepEqual(await R.callLegacyActionOnOneBot12(fakeClient, 'get_login_info'), { user_id: '999', user_name: 'BotName', nickname: 'BotName' });
assert.deepEqual(await R.callLegacyActionOnOneBot12(fakeClient, 'get_status'), { online: true, good: true });
const members = await R.callLegacyActionOnOneBot12(fakeClient, 'get_group_member_list', { group_id: 100 });
assert.equal(calls.at(-1).action, 'get_group_member_list');
assert.equal(calls.at(-1).params.group_id, '100');
assert.deepEqual(members, [{ user_id: '1', nickname: '小明', card: '群名片' }]);
await assert.rejects(() => R.callLegacyActionOnOneBot12(fakeClient, 'get_group_msg_history', { group_id: 1 }), /OneBot12 暂不支持动作 get_group_msg_history/);

// ⑤ OneBot12 事件 → OneBot11 风格事件
const v11 = onebot12EventToV11({
  id: 'e2', time: 1700000100, type: 'message', detail_type: 'group', sub_type: '', self: { platform: 'qq', user_id: '999' },
  group_id: '100', user_id: '200', message_id: 'm2', alt_message: 'hi[图片]',
  message: [{ type: 'text', data: { text: 'hi' } }, { type: 'mention', data: { user_id: '999' } }, { type: 'image', data: { file_id: 'img1' } }],
});
assert.equal(v11.post_type, 'message');
assert.equal(v11.message_type, 'group');
assert.equal(v11.group_id, '100');
assert.equal(v11.user_id, '200');
assert.equal(v11.self_id, '999');
assert.equal(v11.raw_message, 'hi[图片]');
assert.equal(v11.message[1].type, 'at');
assert.equal(v11.message[1].data.qq, '999');
assert.equal(v11.message[2].type, 'image');
assert.equal(v11.sender.user_id, '200');
assert.equal(onebot12EventToV11({ status: 'ok' }), null);

console.log('✅ OneBot12 适配器：动作请求/echo/鉴权/send_message/事件归一化/注册表/旧动作兼容/转V11 通过');
