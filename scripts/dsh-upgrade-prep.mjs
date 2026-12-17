// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * dsh-upgrade-prep.mjs —— DSH 升级前备份（2026-12-14）
 *
 *   node scripts/dsh-upgrade-prep.mjs
 *
 * 做三件事：
 *   1. 把「升级会覆盖/可能被动」的文件拷到 _backups/dsh-upgrade-<时间>/
 *   2. 记录当前版本、app.asar 大小/哈希、会话护栏补丁状态
 *   3. 打印升级后要跑的命令
 *
 * 只读原文件，只写 _backups/；不碰 ~/.dsh 的会话。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME = process.env.USERPROFILE || process.env.HOME || '';
const DSH_HOME = path.join(HOME, '.dsh');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.join(REPO, '_backups', 'dsh-upgrade-' + stamp);

function findAsar() {
  const exe = 'D:\\feiyu\\DeepSeek Harness.exe';
  const cands = [];
  if (fs.existsSync(exe)) cands.push(path.join(path.dirname(exe), 'resources', 'app.asar'));
  cands.push('D:\\feiyu\\resources\\app.asar', 'D:\\deepseek\\resources\\app.asar');
  for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch {} }
  return '';
}
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function copyIf(src, rel) {
  try {
    if (!fs.existsSync(src)) return null;
    const dst = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    return rel;
  } catch { return null; }
}

fs.mkdirSync(OUT, { recursive: true });
const copied = [];

// 1) 仓库侧
for (const rel of ['config.json', 'package.json', 'plugins/surfcore/package.json', 'state/dock-tier.json']) {
  if (copyIf(path.join(REPO, rel), rel)) copied.push(rel);
}
// 2) 用户侧（profile 配置 / MCP 清单）
for (const rel of ['profiles/desktop/package.json', 'cordis.patch.yml', 'surfcore/plugin.log']) {
  if (copyIf(path.join(DSH_HOME, rel), path.join('dsh', rel))) copied.push('dsh/' + rel);
}

// 3) 版本与补丁状态
let version = '';
try {
  const exe = 'D:\\feiyu\\DeepSeek Harness.exe';
  if (fs.existsSync(exe)) {
    const { execFileSync } = await import('node:child_process');
    version = String(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.FileVersion`], { encoding: 'utf8' })).trim();
  }
} catch {}

const asar = findAsar();
let asarInfo = null;
if (asar) {
  const buf = fs.readFileSync(asar);
  let patched = false;
  try {
    const { spawnSync } = await import('node:child_process');
    const r0 = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'patch-dsh-session-guard.mjs'), '--check'], { encoding: 'utf8', timeout: 60000 });
    patched = /状态：patched/.test(String(r0.stdout || '') + String(r0.stderr || ''));
  } catch { patched = false; }
  asarInfo = { path: asar, bytes: buf.length, sha256: sha256(buf).slice(0, 16), patched };
}

const meta = {
  at: new Date().toISOString(),
  dshVersion: version,
  asar: asarInfo,
  repoHead: (() => { try { return fs.readFileSync(path.join(REPO, '.git', 'HEAD'), 'utf8').trim(); } catch { return ''; } })(),
  copied,
};
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

console.log('已备份到：' + OUT);
console.log('  文件：' + copied.length + ' 个');
console.log('  DSH 版本：' + (version || '未知'));
console.log('  app.asar：' + (asarInfo ? asarInfo.bytes + ' bytes，补丁' + (asarInfo.patched ? '在' : '不在') : '未找到'));
console.log('');
console.log('升级完成后跑：');
console.log('  node scripts/dsh-post-upgrade.mjs');
