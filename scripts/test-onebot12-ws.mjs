// SPDX-License-Identifier: MIT
// OneBot12 正向 WebSocket 事件源测试（2026-12-21）
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createOneBot12EventSource } = await import(`file:///${path.join(REPO, 'src', 'platform', 'onebot12-ws.js').replace(/\\/g, '/')}`);

let auth = '';
const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise((r) => wss.once('listening', r));
const port = wss.address().port;
wss.on('connection', (socket, req) => {
  auth = String(req.headers.authorization || '');
  socket.send(JSON.stringify({ status: 'ok', retcode: 0, data: {}, echo: 'x' })); // 非事件（应被忽略）
  socket.send(JSON.stringify({
    id: 'e1', time: 1700000000, type: 'message', detail_type: 'private', sub_type: 'friend',
    self: { platform: 'qq', user_id: '999' }, user_id: '200', message_id: 'm1',
    message: [{ type: 'text', data: { text: 'hi' } }],
  }));
});

const got = [];
const src = createOneBot12EventSource({ url: `ws://127.0.0.1:${port}`, token: 'abc', onEvent: (ev) => got.push(ev) });
await src.connect();
await new Promise((r) => setTimeout(r, 200));
assert.equal(auth, 'Bearer abc', '应带 Bearer token');
assert.equal(got.length, 1, '只应收到事件，忽略动作响应');
assert.equal(got[0].id, 'e1');
assert.equal(got[0].detail_type, 'private');
src.close();
await new Promise((r) => wss.close(r));
console.log('✅ OneBot12 正向 WS 事件源：Bearer/连接/事件(忽略动作响应) 通过');
