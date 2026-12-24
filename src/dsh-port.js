// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// 找到「当前正在运行的那只 DSH」的 Web 地址。
//
// 为什么需要独立模块：DSH 桌面端每次启动会挑一个空闲回环端口（实测 28918 → 15016 →
// 41742 → 42212），而桥接铸造的会话 Cookie 把 host:port 绑进签名载荷，端口错只会 401。
// 正常路径有两条：DSH 拉起桥接时带 `DSH_WEB_URL`，或 `start-with-dsh-port.bat` 先跑
// `scripts/sync-dsh-port.mjs`。但直接 `npm start` / `node src/bridge.js` 时两条都没走，
// config.json 里的旧端口会让桥接一直 401/超时——表现却是「QQ 有消息、DSH 没反应」，
// 极难自查。所以这里把探测抽成共用逻辑：脚本用它写回配置，桥接启动时用它兜底。
//
// 平台：Windows 走 netstat + tasklist；其他平台只做 HTTP 探活（不枚举进程）。
import { execSync } from 'node:child_process';
import fs from 'node:fs';

/** 列出「某个进程在 127.0.0.1 上监听的端口」。 */
/** 解析 /proc/net/tcp(6) 文本：只返回 LISTEN 的回环/通配地址端口（含 inode）。纯函数，便于测试。 */
export function parseProcNetTcp(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10) continue;
    if (String(cols[3] ?? '').toUpperCase() !== '0A') continue;
    const [addr, portHex] = String(cols[1] ?? '').toLowerCase().split(':');
    if (!addr || !portHex) continue;
    const loopback = addr === '0100007f' || addr === '00000000'
      || addr === '00000000000000000000000001000000' || addr === '00000000000000000000000000000000';
    if (!loopback) continue;
    const port = parseInt(portHex, 16);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) continue;
    out.push({ port, inode: String(cols[9] ?? '') });
  }
  return [...new Map(out.map((r) => [r.port, r])).values()];
}

function listeningLoopbackPortsLinux() {
  const rows = [];
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    try { rows.push(...parseProcNetTcp(fs.readFileSync(file, 'utf8'))); } catch {}
  }
  return [...new Map(rows.map((r) => [r.port, r])).values()];
}

function listeningLoopbackPortsDarwin() {
  try {
    const out = execSync('lsof -nP -iTCP -sTCP:LISTEN', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const rows = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cols = line.trim().split(/\s+/);
      if (cols.length < 9) continue;
      const name = cols.slice(8).join(' ');
      const m = name.match(/^(?:127\.0\.0\.1|\[::1\]|\*|0\.0\.0\.0):(\d+)\b/);
      if (!m) continue;
      const port = Number(m[1]);
      if (Number.isInteger(port) && port > 0 && port < 65536) rows.push({ port, pid: String(cols[1] ?? ''), name: cols[0] });
    }
    return [...new Map(rows.map((r) => [r.port, r])).values()];
  } catch { return []; }
}

/** 列出「某个进程在 127.0.0.1 上监听的端口」。 */
export function listeningLoopbackPorts() {
  if (process.platform === 'linux') return listeningLoopbackPortsLinux();
  if (process.platform === 'darwin') return listeningLoopbackPortsDarwin();
  let out = '';
  try {
    out = execSync('netstat -ano -p TCP', { encoding: 'utf8', windowsHide: true });
  } catch {
    return [];
  }
  const rows = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.includes('LISTENING')) continue;
    const cols = line.trim().split(/\s+/);
    const local = cols[1] ?? '';
    const pid = cols[4] ?? '';
    if (!/^127\.0\.0\.1:\d+$/.test(local)) continue;
    rows.push({ port: Number(local.split(':').pop()), pid });
  }
  return rows;
}

function linuxCommandLabel(pid) {
  try {
    const comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    return (comm + ' ' + cmd).trim();
  } catch { return ''; }
}

/** 在 Linux 上把 socket inode 映射到进程命令行（只查需要的 inode）。 */
function linuxSocketOwners(inodes) {
  const want = new Set((inodes ?? []).filter(Boolean));
  const owners = new Map();
  if (!want.size) return owners;
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch { return owners; }
  for (const pid of pids) {
    let fds = [];
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
    let label = null;
    for (const fd of fds) {
      try {
        const link = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
        const m = link.match(/^socket:\[(\d+)\]$/);
        if (!m || !want.has(m[1])) continue;
        if (label === null) label = linuxCommandLabel(pid);
        owners.set(m[1], label);
      } catch {}
    }
  }
  return owners;
}

function processNames() {
  const map = new Map();
  try {
    const out = execSync('tasklist /fo csv /nh', { encoding: 'utf8', windowsHide: true });
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)"/);
      if (m) map.set(m[2], m[1]);
    }
  } catch { /* 拿不到进程名就只按端口探测 */ }
  return map;
}

/** DSH 的 Web 服务对未鉴权请求返回 401（有时 200），并带自己的响应头。 */
export async function looksLikeDsh(port, timeoutMs = 1500) {
  return probeDshBaseUrl(`http://127.0.0.1:${port}`, timeoutMs);
}

/** 枚举本机正在监听的 DSH，返回 `http://127.0.0.1:<port>`；找不到返回 null。 */
export async function discoverDshBaseUrl() {
  let ports = [];
  if (process.platform === 'linux') {
    const rows = listeningLoopbackPortsLinux();
    const owners = linuxSocketOwners(rows.map((r) => r.inode));
    ports = rows.filter((r) => /dsh|harness|deepseek/i.test(owners.get(r.inode) ?? '')).map((r) => r.port);
  } else if (process.platform === 'darwin') {
    ports = listeningLoopbackPortsDarwin()
      .filter((r) => /dsh|harness|deepseek/i.test(String(r.name ?? '')))
      .map((r) => r.port);
  } else if (process.platform === 'win32') {
    const names = processNames();
    ports = listeningLoopbackPorts()
      .filter(({ pid }) => /harness|dsh/i.test(names.get(pid) ?? ''))
      .map(({ port }) => port);
  } else return null;
  const candidates = ports.filter((p, i, all) => all.indexOf(p) === i);
  for (const port of candidates) {
    if (await looksLikeDsh(port)) return `http://127.0.0.1:${port}`;
  }
  return null;
}

/**
 * 这个地址上是否有一个活着的 DSH。
 *
 * 401 = 教科书式的「DSH 在，但要鉴权」；200 只有 Server 头或 /api/status
 * 的 JSON 形状像 DSH 时才认——否则回环上任何一个别的 Web 服务（开发服务器、
 * 别的控制台）都会被当成 DSH，桥接就会把消息投给错误的目标。
 */
export async function probeDshBaseUrl(baseUrl, timeoutMs = 2000) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!base) return false;
  const probe = async (path, readJson = false) => {
    try {
      const res = await fetch(`${base}${path}`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 401) { await res.body?.cancel?.(); return true; }
      if (res.status !== 200) { await res.body?.cancel?.(); return false; }
      if (readJson) {
        const body = await res.json().catch(() => null);
        const looks = body && typeof body === 'object'
          && ('modelConnection' in body || 'latestEventCursor' in body || 'sessions' in body);
        if (looks) return true;
      } else {
        const server = String(res.headers.get('server') ?? '');
        await res.body?.cancel?.();
        if (/dsh/i.test(server)) return true;
      }
    } catch {}
    return false;
  };
  // 桌面内嵌宿主可能没有 `server: dsh` 头，但 /api/status 一定存在；
  // 先看 API 形状，再看旧版根路径头，避免把「HTTP 通但缺 remote.mux」误报成连不上。
  if (await probe('/api/status', true)) return true;
  return probe('/', false);
}

/** 只对回环地址做「端口漂移」兜底；远程 DSH 由用户显式配置，不能被本地探测覆盖。 */
export function isLoopbackBaseUrl(baseUrl) {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(baseUrl ?? '').trim());
}
