// SPDX-License-Identifier: MIT
// OneBot ports 层（2026-12-21）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resolveOneBotConfig, createOneBotClient, createOneBotFromConfig } = await import(`file:///${path.join(REPO, 'src', 'platform', 'onebot-client.js').replace(/\\/g, '/')}`);

// ① 配置兼容：新名优先、旧名兜底、默认值
assert.deepEqual(resolveOneBotConfig({ onebot: { httpUrl: 'http://x:1/', token: 't1' }, snowluma: { httpUrl: 'http://y:1' } }).httpUrl, 'http://x:1');
assert.equal(resolveOneBotConfig({ onebot: {}, snowluma: { httpUrl: 'http://legacy:3000', accessToken: 'old' } }).source, 'onebot');
assert.equal(resolveOneBotConfig({ snowluma: { httpUrl: 'http://legacy:3000', accessToken: 'old' } }).token, 'old');
assert.equal(resolveOneBotConfig({}).httpUrl, 'http://127.0.0.1:3000');

// ③ 示例配置里 onebot 段能被解析（用户按示例填即可）
const example = JSON.parse(fs.readFileSync(path.join(REPO, 'config.example.json'), 'utf8'));
const exOne = resolveOneBotConfig(example);
assert.equal(exOne.source, 'onebot', '示例配置应带 onebot 段');
assert.equal(typeof exOne.wsUrl, 'string');

// ② 假 OneBot v11 HTTP 服务
const seen = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ url: req.url, auth: req.headers.authorization || '', body });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/get_login_info') return res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 123, nickname: '测试号' } }));
    if (req.url === '/send_private_msg') return res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: 7 } }));
    if (req.url === '/fail') { res.statusCode = 426; return res.end('{}'); }
    if (req.url === '/badret') return res.end(JSON.stringify({ status: 'failed', retcode: 100, wording: '无权限' }));
    res.end(JSON.stringify({ status: 'ok', retcode: 0, data: {} }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const c = createOneBotFromConfig({ onebot: { httpUrl: base, token: 'abc' } });
  assert.equal((await c.getLoginInfo()).nickname, '测试号');
  assert.equal(seen.at(-1).auth, 'Bearer abc');
  assert.equal((await c.sendPrivateMessage(42, [{ type: 'text', data: { text: 'hi' } }])).message_id, 7);
  assert.deepEqual(JSON.parse(seen.at(-1).body), { user_id: 42, message: [{ type: 'text', data: { text: 'hi' } }] });
  await assert.rejects(() => c.call('badret'), /retcode=100/);
  await assert.rejects(() => c.call('fail'), /HTTP 426/);
  const c2 = createOneBotClient({ httpUrl: base });
  await c2.getLoginInfo();
  assert.equal(seen.at(-1).auth, '', '无 token 时不带 Authorization');
  assert.throws(() => createOneBotClient({ httpUrl: '' }), /缺少 httpUrl/);
} finally {
  server.close();
}
console.log('✅ OneBot ports 层：配置兼容/客户端/鉴权/错误 通过');
