// post-restart-verify.mjs —— 重启后自检：进程在不在、MCP 能不能加载、新工具在不在、桥接端口通不通。
// 结果同时写到 state/restart-verify.txt（重启会把当前会话打断，所以必须落盘）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(REPO, 'state', 'restart-verify.txt');
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

const tcpOk = (port, host = '127.0.0.1', ms = 3000) => new Promise((resolve) => {
  const s = net.connect({ port, host });
  const t = setTimeout(() => { s.destroy(); resolve(false); }, ms);
  s.on('connect', () => { clearTimeout(t); s.destroy(); resolve(true); });
  s.on('error', () => { clearTimeout(t); resolve(false); });
});

function mcpTools() {
  return new Promise((resolve) => {
    const p = spawn('node', [path.join(REPO, 'src', 'mcp-snowluma-safe.js')], { cwd: REPO, windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { out += d.toString(); });
    const send = (o) => { try { p.stdin.write(JSON.stringify(o) + '\n'); } catch {} };
    setTimeout(() => send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify', version: '1' } } }), 400);
    setTimeout(() => send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }), 900);
    setTimeout(() => {
      const names = [...out.matchAll(/"name":"([a-z_]+)"/g)].map((m) => m[1]);
      try { p.kill(); } catch {}
      resolve(names);
    }, 3000);
  });
}

async function main() {
  say(`== 重启自检 ${new Date().toISOString()} ==`);

  const procs = spawn('powershell.exe', ['-NoProfile', '-Command', '(Get-Process "DeepSeek Harness" -ErrorAction SilentlyContinue | Measure-Object).Count']);
  let cnt = '';
  procs.stdout.on('data', (d) => { cnt += d.toString(); });
  await new Promise((r) => procs.on('close', r));
  say(`DSH 进程数: ${cnt.trim()} ${Number(cnt.trim()) > 0 ? '✅' : '❌ 没起来'}`);

  let port = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(REPO, 'state', 'dsh-port.json'), 'utf8'));
    port = Number(j.port ?? j) || null;
  } catch {}
  say(`GUI 端口: ${port ?? '（读不到 state/dsh-port.json）'}`);
  if (port) say(`GUI 可用: ${(await tcpOk(port)) ? '✅' : '❌'}`);
  say(`桥接控制台 3100: ${(await tcpOk(3100)) ? '✅' : '❌（可能没启动，看 state/bridge.log）'}`);

  const names = await mcpTools();
  say(`MCP 工具数: ${names.length}`);
  for (const t of ['game_start', 'game_screen', 'click_button', 'game_calibrate']) {
    say(`  ${t}: ${names.includes(t) ? '✅ 已注册' : '❌ 缺失'}`);
  }
  say(`  click_text / mouse_control: ${names.includes('click_text') && names.includes('mouse_control') ? '✅' : '❌'}`);
  fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
}

main().catch((e) => { say('自检异常: ' + (e?.message ?? e)); fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8'); });
