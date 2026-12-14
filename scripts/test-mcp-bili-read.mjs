// 测试 B站 只读工具（挂在 snowluma-host MCP server 上，见 src/bili-read-tools.js）。
//
// 默认**离线**（audit 门禁必须离线可过）：校验注册面 + 失败路径 + 没有写操作。
//   node scripts/test-mcp-bili-read.mjs           离线
//   node scripts/test-mcp-bili-read.mjs --live    真读 B站（网络）
//   node scripts/test-mcp-bili-read.mjs --stdio   走真实 MCP stdio 握手（需能 spawn 子进程）
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMe, readVideo, readComments, readDynamics, registerBiliReadTools } from '../src/bili-read-tools.js';

const hostEntry = fileURLToPath(new URL('../src/mcp-host-server.js', import.meta.url));
const toolsEntry = fileURLToPath(new URL('../src/bili-read-tools.js', import.meta.url));
const args = new Set(process.argv.slice(2));
const live = args.has('--live');
const stdio = args.has('--stdio');

function textOf(result) {
  return String(result?.content?.[0]?.text ?? '');
}
function parse(result) {
  try { return JSON.parse(textOf(result)); } catch { return null; }
}
function assert(cond, message) {
  if (!cond) { console.error(`❌ ${message}`); process.exit(1); }
}

// ── 1) 注册面：四个只读工具，且没有写操作迹象 ─────────────────────────────
// 用假 server 真调一次 registerBiliReadTools（不需要 spawn，也不会连 MCP）。
const registered = [];
registerBiliReadTools({
  tool(name, description, schema, handler) { registered.push({ name, description, schema, handler }); return {}; },
});
const names = registered.map((t) => t.name).sort();
assert(names.join(',') === 'bili_comments,bili_dynamics,bili_me,bili_video',
  `注册的工具清单不符：${names.join(', ')}`);
for (const t of registered) assert(t.description && t.handler, `${t.name} 必须有描述和处理函数`);

const source = fs.readFileSync(toolsEntry, 'utf8');
assert(!/method:\s*['"]POST['"]/i.test(source), 'B站 只读工具不允许出现 POST');
assert(fs.readFileSync(hostEntry, 'utf8').includes('registerBiliReadTools(server)'),
  'mcp-host-server.js 必须真的调用 registerBiliReadTools');

// ── 2) 失败路径：结构化 code/hint，且不发网络请求 ─────────────────────────
const badBv = parse(await readVideo({ bv: 'not-a-bv' }));
assert(badBv?.ok === false && badBv.code === 'bad-bv' && badBv.hint, 'bad-bv 必须是 {ok:false, code, error, hint}');

const badOid = parse(await readComments({}));
assert(badOid?.ok === false && badOid.code === 'bad-oid' && badOid.hint, 'bad-oid 必须是 {ok:false, code, error, hint}');

// ── 3) 可选：真实 MCP stdio 握手（snowluma-host 应同时暴露 snowluma_status）──
if (stdio) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'bridge-test', version: '0.1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [hostEntry] }));
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  for (const name of ['bili_comments', 'bili_dynamics', 'bili_me', 'bili_video', 'snowluma_status']) {
    assert(names.includes(name), `stdio 工具清单缺少：${name}（实际：${names.join(', ')}）`);
  }
  const badMid = await client.callTool({ name: 'bili_dynamics', arguments: { mid: 'abc' } });
  assert(badMid?.isError === true, '非法 mid 必须被 schema 拒绝');
  console.log('✅ MCP stdio 握手通过');
}

// ── 4) 可选：真实只读调用 ───────────────────────────────────────────────────
if (live) {
  for (const [name, fn, arg] of [
    ['bili_me', readMe, {}],
    ['bili_video', readVideo, { bv: 'BV1og411W7Q2' }],
    ['bili_comments', readComments, { bv: 'BV1og411W7Q2', pageSize: 2 }],
    ['bili_dynamics', readDynamics, { limit: 2 }],
  ]) {
    const result = await fn(arg);
    const payload = parse(result);
    console.log(`--- ${name} ---\n${textOf(result)}`);
    assert(payload?.ok === true, `${name} live 调用失败`);
  }
}

console.log(`✅ bili-read 通过（${live ? '含真实调用' : '离线'}）`);
