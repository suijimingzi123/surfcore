// SPDX-License-Identifier: MIT
// OneBot12 正向 WS → bridge（本地假 OneBot12 服务）2026-12-21
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise((r) => wss.once('listening', r));
const port = wss.address().port;
let socket = null;
wss.on('connection', (ws) => { socket = ws; ws.on('error', () => {}); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const h = await bridgeHarness({
  config: { adapter: 'onebot12', onebot12: { wsUrl: `ws://127.0.0.1:${port}`, httpUrl: 'http://127.0.0.1:1', accessToken: '' } },
});
try {
  h.setMode('closed-agent');
  for (let i = 0; i < 50 && !socket; i++) await sleep(100);
  assert.ok(socket, 'bridge 应通过 OneBot12 WS 事件源连上来');
  const before = h.calls.prompts.length;
  socket.send(JSON.stringify({
    id: 'e1', time: Math.floor(Date.now() / 1000), type: 'message', detail_type: 'private', sub_type: 'friend',
    self: { platform: 'qq', user_id: '999' }, user_id: '123', message_id: 'm1', alt_message: 'OB12集成测试',
    message: [{ type: 'text', data: { text: 'OB12集成测试' } }, { type: 'image', data: { file_id: 'img1' } }],
  }));
  let got = false;
  for (let i = 0; i < 60; i++) {
    if (h.calls.prompts.length > before) { got = true; break; }
    await sleep(100);
  }
  assert.ok(got, 'OneBot12 事件应经转换进入 bridge（产出 prompt）');
  assert.ok(JSON.stringify(h.calls.prompts.at(-1)).includes('OB12集成测试'), 'prompt 应带事件文本');
  assert.ok(h.calls.http.some((x) => x.body?.action === 'get_user_info' && x.body?.params?.user_id === '123'), 'OneBot12 事件应调用 get_user_info 补昵称');
  assert.ok(h.calls.http.some((x) => x.body?.action === 'get_file' && x.body?.params?.file_id === 'img1'), 'OneBot12 图片段应调用 get_file 换 URL');
  // 发送：bridge 的 onebotSend 应走 OneBot12 适配器 → send_message
  const beforeHttp = h.calls.http.length;
  await h.sendToQQ('private:123', 'hello-ob12');
  const sent = h.calls.http.slice(beforeHttp).find((x) => x.body?.action === 'send_message');
  assert.ok(sent, 'OneBot12 发送应调用 send_message');
  assert.equal(sent.body.params.detail_type, 'private');
  assert.equal(sent.body.params.user_id, '123');
  assert.deepEqual(sent.body.params.message, [{ type: 'text', data: { text: 'hello-ob12' } }]);
} finally {
  try { socket?.close(); } catch {}
  await new Promise((r) => wss.close(r));
  await h.close();
}
console.log('✅ OneBot12 正向 WS → bridge handleIncoming 集成：事件送达并产出 prompt 通过');
process.exit(0);
