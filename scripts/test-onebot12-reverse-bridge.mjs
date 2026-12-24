// SPDX-License-Identifier: MIT
// OneBot12 反向 WS → bridge（本地假 OneBot12 实现主动连入）2026-12-23
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const port = 6711;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const h = await bridgeHarness({
  config: {
    platformProtocol: 'onebot12',
    onebot12: {
      wsUrl: 'ws://127.0.0.1:1', httpUrl: 'http://127.0.0.1:1',
      reverse: { enabled: true, host: '127.0.0.1', port, path: '/onebot12' },
    },
  },
});
let ws;
try {
  h.setMode('closed-agent');
  // 等 bridge 的反向 WS 服务起来
  for (let i = 0; i < 50; i++) {
    ws = new WebSocket(`ws://127.0.0.1:${port}/onebot12`);
    const opened = await new Promise((resolve) => {
      ws.once('open', () => resolve(true));
      ws.once('error', () => resolve(false));
    });
    if (opened) break;
    try { ws.terminate(); } catch {}
    ws = null;
    await sleep(100);
  }
  assert.ok(ws, 'bridge 的 OneBot12 反向 WS 应可连接');
  const before = h.calls.prompts.length;
  ws.send(JSON.stringify({
    id: 'r1', time: Math.floor(Date.now() / 1000), type: 'message', detail_type: 'private', sub_type: 'friend',
    self: { platform: 'qq', user_id: '999' }, user_id: '123', message_id: 'm-r1', alt_message: 'OB12反向测试',
    message: [{ type: 'text', data: { text: 'OB12反向测试' } }],
  }));
  let got = false;
  for (let i = 0; i < 60; i++) {
    if (h.calls.prompts.length > before) { got = true; break; }
    await sleep(100);
  }
  assert.ok(got, '反向 WS 的 OneBot12 事件应进入 handleIncoming');
  assert.ok(JSON.stringify(h.calls.prompts.at(-1)).includes('OB12反向测试'));
  // 鉴权：配置 token 后，无 token 连接应被拒绝
} finally {
  try { ws?.close(); } catch {}
  await h.close();
}
console.log('✅ OneBot12 反向 WS → bridge handleIncoming 集成：事件送达并产出 prompt 通过');
process.exit(0);
