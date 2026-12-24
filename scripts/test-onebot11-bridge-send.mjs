// SPDX-License-Identifier: MIT
// 通用 OneBot11（config.onebot）文本发送走标准 HTTP（2026-12-24）
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const h = await bridgeHarness({
  config: {
    onebot: { wsUrl: 'ws://127.0.0.1:1', httpUrl: 'http://127.0.0.1:1', accessToken: '' },
  },
});
try {
  h.setMode('closed-agent');
  const before = h.calls.http.length;
  await h.sendToQQ('private:123', 'hello-ob11');
  const sent = h.calls.http.slice(before).find((x) => x.url.endsWith('/send_private_msg'));
  assert.ok(sent, '通用 OneBot11 文本应调用 HTTP send_private_msg');
  assert.equal(sent.body.user_id, 123);
  assert.deepEqual(sent.body.message, [{ type: 'text', data: { text: 'hello-ob11' } }]);
} finally {
  await h.close();
}
console.log('✅ 通用 OneBot11 文本发送：HTTP send_private_msg 参数正确 通过');
process.exit(0);
