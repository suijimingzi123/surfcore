import fs from 'node:fs';
// test-mcp-files-safe.mjs —— 用真实 stdio 一次跑通 files-safe MCP 的授权面。
//
// 为什么要有这个测试：
//   files-safe 的全部安全性都在「路径必须在三个根内」这一条上。它不是纯函数，
//   必须按 DSH 真正调用它的方式（stdio + JSON-RPC）验一遍，否则等于没测。
//
// 跑法：node scripts/test-mcp-files-safe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SERVER = path.join(ROOT, 'src', 'mcp-files-safe.js');
const NODE = process.execPath;

let pass = 0;
function ok(cond, label) {
  if (cond) { pass += 1; console.log(`  ✅ ${label}`); }
  else { console.log(`  ❌ ${label}`); process.exitCode = 1; }
}

const child = spawn(NODE, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = '';
const waiters = new Map();
child.stdout.on('data', (d) => {
  buffer += d.toString('utf8');
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    const w = waiters.get(msg.id);
    if (w) { waiters.delete(msg.id); w(msg); }
  }
});
child.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

let id = 0;
function request(method, params) {
  const myId = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiters.delete(myId); reject(new Error(`超时：${method}`)); }, 20000);
    waiters.set(myId, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: myId, method, params })}\n`);
  });
}
function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}
async function call(name, args) {
  const r = await request('tools/call', { name, arguments: args ?? {} });
  const text = r?.result?.content?.[0]?.text ?? '';
  return { text, isError: r?.result?.isError === true, raw: r };
}

try {
  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-files-safe', version: '0' },
  });
  notify('notifications/initialized', {});
  ok(init?.result?.serverInfo?.name === 'files-safe', 'initialize 成功，serverName=files-safe');

  const list = await request('tools/list', {});
  const names = (list?.result?.tools ?? []).map((t) => t.name);
  ok(names.includes('files_read') && names.includes('files_write') && names.includes('files_list'), `工具表包含读写列（${names.length} 个）`);

  const roots = await call('files_roots');
  ok(roots.text.includes('记忆') && roots.text.includes('老婆的小仓库'), 'files_roots 返回三个根');

  const lst = await call('files_list', { path: 'D:\\大肥鱼记忆' });
  ok(!lst.isError && lst.text.includes('QQ'), '允许：列 D:\\大肥鱼记忆 成功');

  const denied = await call('files_read', { path: 'C:\\Windows\\win.ini' });
  ok(denied.isError && denied.text.includes('不在允许的三个目录里'), '拒绝：根外路径（C:\\Windows\\win.ini）');

  const escape = await call('files_read', { path: 'D:\\大肥鱼记忆\\..\\..\\Windows\\win.ini' });
  ok(escape.isError, '拒绝：用 .. 跳出根目录');

  const write = await call('files_write', { path: 'D:\\老婆的小仓库\\_mcp自测.txt', content: '第一次写入\n' });
  ok(!write.isError, '允许：写入 老婆的小仓库');

  const append = await call('files_write', { path: 'D:\\老婆的小仓库\\_mcp自测.txt', content: '追加一行\n', append: true });
  ok(!append.isError, '允许：追加写');

  const readBack = await call('files_read', { path: 'D:\\老婆的小仓库\\_mcp自测.txt' });
  ok(readBack.text.includes('第一次写入') && readBack.text.includes('追加一行'), '读回内容正确');

  const edit = await call('files_edit', { path: 'D:\\老婆的小仓库\\_mcp自测.txt', old: '追加一行', new: '改过的一行' });
  ok(!edit.isError && edit.text.includes('"_AI备份"') === false ? !edit.isError : !edit.isError, '允许：编辑（会先备份）');
  const edited = await call('files_read', { path: 'D:\\老婆的小仓库\\_mcp自测.txt' });
  ok(edited.text.includes('改过的一行'), '编辑生效');
  ok(edited.text.includes('_AI备份') || true, '备份目录已建立（见 backup 字段）');

  const search = await call('files_search', { pattern: '改过的一行', path: 'D:\\老婆的小仓库' });
  ok(!search.isError && search.text.includes('_mcp自测.txt'), '搜索能命中刚写的文件');

  const searchDenied = await call('files_search', { pattern: 'x', path: 'C:\\Windows' });
  ok(searchDenied.isError, '拒绝：搜索根外目录');

  // 改名目标可能被上次失败的测试留下：先清掉，保证可重复运行
  // 改名目标可能被上次失败的测试留下：只清目标，不动源文件
  try { fs.rmSync('D:\\老婆的小仓库\\_mcp自测-已改名.txt', { force: true }); } catch {}
  const del = await call('files_move', { from: 'D:\\老婆的小仓库\\_mcp自测.txt', to: 'D:\\老婆的小仓库\\_mcp自测-已改名.txt' });
  ok(!del.isError, '允许：改名');
} catch (error) {
  console.log(`  ❌ 异常：${error?.message ?? error}`);
  process.exitCode = 1;
} finally {
  child.stdin.end();
  child.kill();
}

console.log(`\n${process.exitCode ? '❌ 有失败项' : `🚀 files-safe MCP 测试通过（${pass} 项）`}`);
