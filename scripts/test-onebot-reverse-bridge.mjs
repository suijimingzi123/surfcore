// SPDX-License-Identifier: MIT
// 反向 WS → bridge handleIncoming 的本地集成测试（2026-12-21）
// 不需要 QQ：在 bridgeHarness 里开 config.onebot.reverse，用假 OneBot 客户端发一条事件。
import assert from 'node:assert/strict';
import net from 'node:net';
import WebSocket from 'ws';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const freePort = await new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const h = await bridgeHarness({
  config: { onebot: { reverse: { enabled: true, host: '127.0.0.1', port: freePort, token: 'abc', path: '/onebot11' } } },
});
try {
  h.setMode('closed-agent');
  // 等反向 WS 服务器起来
  let ws = null;
  for (let i = 0; i < 40 && !ws; i++) {
    try {
      ws = await new Promise((resolve, reject) => {
        const c = new WebSocket(`ws://127.0.0.1:${freePort}/onebot11?access_token=abc`);
        c.once('open', () => resolve(c));
        c.once('error', reject);
      });
    } catch { await sleep(100); }
  }
  assert.ok(ws, 'bridge 应监听 config.onebot.reverse 端口');
  const before = h.calls.prompts.length;
  ws.send(JSON.stringify({
    post_type: 'message', message_type: 'private', sub_type: 'friend',
    self_id: 999, user_id: 123, message_id: 77, time: Math.floor(Date.now() / 1000),
    raw_message: '反测-集成测试',
    message: [{ type: 'text', data: { text: '反测-集成测试' } }],
    sender: { user_id: 123, nickname: 'tester' },
  }));
  let got = false;
  for (let i = 0; i < 60; i++) {
    if (h.calls.prompts.length > before) { got = true; break; }
    await sleep(100);
  }
  assert.ok(got, '反向 WS 事件应进入 bridge（以产生 prompt 为证）');
  assert.ok(JSON.stringify(h.calls.prompts.at(-1)).includes('反测-集成测试'), 'prompt 应带事件文本');
  ws.close();
} finally {
  await h.close();
}
console.log('✅ 反向 WS → bridge handleIncoming 集成：事件送达并产出 prompt 通过');
