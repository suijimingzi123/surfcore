// 「手动粘贴 B站 Cookie」的落盘顺序回归：**nav 验不过就一个字都不许写**。
//
// 为什么值得单独一条：旧实现（plugins/surfcore/lib/index.js 的 action === 'cookie'）
// 先 writeJsonAtomic(BILI_CRED) 再请求 nav —— 一次粘错/过期就把能用的凭据覆盖成坏的，
// 而配置里的 self 还是旧号，设置页还显示"已写入"。这里用假的 fetch 把三种失败形态
// （未登录 / 网络失败 / 缺字段）和成功形态都钉住，并直接比对文件字节。
//
// 只碰临时 DSH_HOME，绝不读写真实 ~/.dsh。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-cookie-'));
process.env.DSH_HOME = tmp;

// paths.js 在 import 时就把 DSH_HOME 固定下来了，所以必须先设环境变量再动态 import。
const { verifyAndSaveFishCookies } = await import('../lib/bili-qr-login.mjs');
const { BILI_CRED, BILI_CONFIG } = await import('../lib/paths.js');

let failures = 0;
async function test(name, run) {
  try { await run(); console.log('PASS', name); }
  catch (error) { failures += 1; console.error('FAIL', name, '—', error?.stack ?? error); }
}

// 预置一份「能用的旧凭据 + 旧 self」，用来断言失败路径没动它。
const OLD_CRED = { sessdata: 'old-sess', bili_jct: 'old-jct', mid: '111', name: '旧号' };
const OLD_CONFIG = { self: { mid: '111', name: '旧号' }, owner: { mid: '222', name: '主人' } };
function seed() {
  fs.mkdirSync(path.dirname(BILI_CRED), { recursive: true });
  fs.writeFileSync(BILI_CRED, JSON.stringify(OLD_CRED), 'utf8');
  fs.writeFileSync(BILI_CONFIG, JSON.stringify(OLD_CONFIG), 'utf8');
}
const credBytes = () => fs.readFileSync(BILI_CRED, 'utf8');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const navReply = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const goodNav = navReply({ data: { isLogin: true, mid: 350704280, uname: '找到一只肥鱼出来' } });
const loggedOut = navReply({ data: { isLogin: false, mid: 0 } });
const networkDown = async () => { throw new Error('ECONNRESET'); };

await test('nav 说未登录：拒绝落盘，旧凭据与旧 self 逐字节不变', async () => {
  seed();
  const before = credBytes();
  const result = await verifyAndSaveFishCookies(
    { sessdata: 'bad', bili_jct: 'bad' }, { fetchImpl: loggedOut }
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not-logged-in');
  assert.match(result.error, /没有写入/);
  assert.equal(credBytes(), before, 'credential 文件被动了');
  assert.deepEqual(readJson(BILI_CONFIG).self, OLD_CONFIG.self, 'self 被动了');
});

await test('nav 请求抛错（断网/超时）：同样不写，返回 not-logged-in', async () => {
  seed();
  const before = credBytes();
  const result = await verifyAndSaveFishCookies({ sessdata: 's', bili_jct: 'j' }, { fetchImpl: networkDown });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not-logged-in');
  assert.equal(credBytes(), before);
});

await test('缺字段：不发请求、不落盘', async () => {
  seed();
  const before = credBytes();
  let called = 0;
  const spy = async () => { called += 1; return goodNav(); };
  const result = await verifyAndSaveFishCookies({ sessdata: 'only-sess' }, { fetchImpl: spy });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'incomplete');
  assert.equal(called, 0, '缺字段时不应该浪费时间请求 nav');
  assert.equal(credBytes(), before);
});

await test('nav 通过：写入 mid/name/savedAt + 同步 self，且 cookie 真的发给了 nav', async () => {
  seed();
  let sentCookie = '';
  const spy = async (url, init) => {
    assert.match(String(url), /web-interface\/nav/);
    sentCookie = init.headers.cookie;
    return goodNav();
  };
  const result = await verifyAndSaveFishCookies(
    { sessdata: '  SESS-OK  ', bili_jct: ' JCT-OK ', buvid3: ' BUV ' }, { fetchImpl: spy }
  );
  assert.equal(result.ok, true);
  assert.equal(sentCookie, 'SESSDATA=SESS-OK; bili_jct=JCT-OK; buvid3=BUV', '发给 nav 的 cookie 应已 trim');
  const saved = readJson(BILI_CRED);
  assert.equal(saved.sessdata, 'SESS-OK', '两端空白要去掉，否则 B站 会 401');
  assert.equal(saved.bili_jct, 'JCT-OK');
  assert.equal(saved.mid, '350704280', '扫码/手动两条路要写出同样的凭据形状');
  assert.equal(saved.name, '找到一只肥鱼出来');
  assert.ok(saved.savedAt, '缺 savedAt 会让 readFishAccount() 的时间显示空白');
  assert.deepEqual(readJson(BILI_CONFIG).self, { mid: '350704280', name: '找到一只肥鱼出来' });
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log('OK test-bili-cookie-verify');
