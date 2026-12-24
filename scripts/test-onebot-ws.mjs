// SPDX-License-Identifier: MIT
// OneBot WebSocket：用假 OneBot v11 服务验证「事件接收 + token 走 URL query」
// 2026-12-21：这证明换别的 OneBot 实现时，事件通道本身不需要 SnowLuma。
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { SnowLumaWebSocketClient } from '@snowluma/sdk';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
let seenUrl = '';
let upgraded = false;

const server = http.createServer((req, res) => { res.statusCode = 404; res.end('no http'); });
server.on('upgrade', (req, socket) => {
  if (!String(req.url || '').startsWith('/')) { socket.destroy(); return; }
  upgraded = true;
  seenUrl = String(req.url || '');
  const key = req.headers['sec-websocket-key'];
  const accept = crypto.createHash('sha1').update(String(key) + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const event = {
    post_type: 'message', message_type: 'group', group_id: 111, user_id: 222, self_id: 333, message_id: 1,
    raw_message: 'hi', message: [{ type: 'text', data: { text: 'hi' } }],
    sender: { user_id: 222, nickname: 'qa', card: 'qa' }, time: Math.floor(Date.now() / 1000),
  };
  const payload = Buffer.from(JSON.stringify(event));
  let head;
  if (payload.length < 126) head = Buffer.from([0x81, payload.length]);
  else { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(payload.length, 2); }
  setTimeout(() => { try { socket.write(Buffer.concat([head, payload])); } catch {} }, 180);
  socket.on('error', () => {});
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const bot = new SnowLumaWebSocketClient({ url: `ws://127.0.0.1:${port}`, accessToken: 'abc', reconnect: false });
try {
  const received = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 4000);
    bot.onGroupMessage((ev) => {
      clearTimeout(timer);
      resolve({ group: ev.group_id, user: ev.user_id, text: ev.raw_message });
    });
    bot.connect().catch((error) => { clearTimeout(timer); resolve({ error: error?.message || String(error) }); });
  });
  assert.ok(received && !received.error, '应收到群事件');
  assert.equal(received.group, 111);
  assert.equal(received.user, 222);
  assert.equal(received.text, 'hi');
  assert.equal(upgraded, true, '应完成 WebSocket 升级');
  assert.match(seenUrl, /access_token=abc/, 'token 应通过 URL query 传给 OneBot 服务');
} finally {
  try { bot.close(1000, 'bye'); } catch {}
  server.close();
}
console.log('✅ OneBot WebSocket：假 v11 服务升级成功、token query、事件到达 通过');
process.exit(0);
