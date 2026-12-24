// SPDX-License-Identifier: MIT
// 反向 WebSocket（OneBot 实现主动连我们）2026-12-21
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createOneBot11ReverseServer } = await import(`file:///${path.join(REPO, 'src', 'platform', 'onebot11-reverse-ws.js').replace(/\\/g, '/')}`);

const got = [];
const srv = createOneBot11ReverseServer({ host: '127.0.0.1', port: 0, token: 'abc', path: '/onebot11', onEvent: (ev) => got.push(ev) });
await srv.ready();
const base = `ws://127.0.0.1:${srv.port}`;

// ① 正确 token（Authorization: Bearer）→ 能连上、事件能到达
const ws1 = new WebSocket(`${base}/onebot11`, { headers: { Authorization: 'Bearer abc' } });
await new Promise((resolve, reject) => { ws1.once('open', resolve); ws1.once('error', reject); });
ws1.send(JSON.stringify({ post_type: 'message', message_type: 'private', user_id: 1, raw_message: 'hi' }));
await new Promise((r) => setTimeout(r, 120));
assert.equal(got.length, 1);
assert.equal(got[0].raw_message, 'hi');

// ② 无 token → 401 拒绝
const bad = await new Promise((resolve) => {
  const ws = new WebSocket(`${base}/onebot11`);
  ws.once('unexpected-response', (_req, res) => { resolve(res.statusCode); ws.terminate(); });
  ws.once('open', () => { ws.terminate(); resolve('opened'); });
  ws.once('error', () => resolve('error'));
});
assert.equal(bad, 401, '无 token 应被拒');

// ③ access_token query 也能通过
const ws2 = new WebSocket(`${base}/onebot11?access_token=abc`);
await new Promise((resolve, reject) => { ws2.once('open', resolve); ws2.once('error', reject); });
ws2.send(JSON.stringify({ post_type: 'message', message_type: 'group', group_id: 9, raw_message: 'yo' }));
await new Promise((r) => setTimeout(r, 120));
assert.equal(got.length, 2);
assert.equal(got[1].group_id, 9);

ws1.close(); ws2.close();
await srv.close();
console.log('✅ OneBot11 反向 WS：鉴权(Bearer/query)/拒绝无 token/事件到达 通过');
