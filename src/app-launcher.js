// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn, execFile } from 'node:child_process';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PS1 = path.join(REPO, 'scripts', 'launch-detached.ps1');

/** 白名单：只允许启动这些，避免变成任意程序启动器。 */
export const APPS = {
  明日方舟: 'D:\\zmd\\Hypergryph Launcher\\games\\Arknights Game\\Arknights.exe',
  鹰角启动器: 'C:\\Users\\Public\\Desktop\\鹰角启动器.lnk',
  MuMu模拟器: 'C:\\Users\\Public\\Desktop\\MuMu模拟器.lnk',
};

/**
 * 每个白名单程序对应的「进程特征」，用来判断**是不是已经在跑**。
 *
 * 为什么必须有（2026-11-21 事故）：launch_app 原来只 spawn，不查重。
 * 游戏已经开着时再点一次 → 第二个实例被游戏自己的单实例保护拦下，
 * 弹一个英文框 `Fatal error / Another instance is already running`，
 * 肥鱼看不懂、主人也一脸问号，只能干等它自己消失。
 *
 * pathPrefix 用来消歧（`Launcher.exe` 这种名字太常见，必须限定安装目录）。
 */
const RUNNING_MATCH = {
  明日方舟: { image: 'Arknights', pathPrefix: 'D:\\zmd\\Hypergryph Launcher\\' },
  鹰角启动器: { image: 'Launcher', pathPrefix: 'D:\\zmd\\Hypergryph Launcher\\' },
  MuMu模拟器: { image: 'MuMuPlayer' },
};

export function listApps() {
  return Object.keys(APPS);
}

/**
 * 找已经在跑的同类进程；找不到返回 null。
 * 用 PowerShell 而不是 tasklist：需要按**完整路径**过滤，tasklist 只能匹配镜像名。
 */
function findRunningPid({ image, pathPrefix }) {
  return new Promise((resolve) => {
    const filter = pathPrefix
      ? `| Where-Object { $_.Path -like ${"'" + pathPrefix + "*'" } }`
      : '';
    const script = [
      // PowerShell 重定向输出默认走系统 ANSI（GBK），中文窗口标题会变乱码；强制 UTF-8。
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
      `$p = Get-Process -Name '${image}' -ErrorAction SilentlyContinue ${filter} | Select-Object -First 1`,
      'if ($p) { "$($p.Id)|$($p.ProcessName)|$($p.MainWindowTitle)" }',
    ].join('; ');
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 15000 },
      (error, stdout) => {
        if (error) return resolve(null);
        const line = String(stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
        const m = /^(\d+)\|([^|]*)\|(.*)$/.exec(line);
        if (!m) return resolve(null);
        resolve({ pid: Number(m[1]), processName: m[2], title: m[3] || '' });
      });
  });
}

/**
 * 关掉白名单里的程序：先**正常关**（对主窗口发 WM_CLOSE，等于点右上角 ×），
 * 等一会儿还在才强制结束。
 *
 * 为什么需要（2026-11-21）：她只有 launch_app 没有关的工具，想重开游戏只能派活给工作区去关；
 * 关不干净就再拉一次 → 第二个实例 → 又弹 “Another instance is already running”。
 *
 * @param {string} app 白名单里的名字
 * @param {{waitMs?:number}} [opts] 优雅关闭的等待时间（默认 8 秒）
 * @returns {Promise<{ok:boolean, app:string, pid?:number, result:'not-running'|'closed'|'forced'}>}
 */
export async function closeApp(app, { waitMs = 8000 } = {}) {
  const match = RUNNING_MATCH[app];
  if (!APPS[app]) throw new Error(`不在白名单：${app}（可选：${Object.keys(APPS).join('、')}）`);
  if (!match) throw new Error(`${app} 没有配进程特征，不知道怎么关`);

  const filter = match.pathPrefix
    ? `| Where-Object { $_.Path -like '${match.pathPrefix}*' }`
    : '';
  const seconds = Math.max(1, Math.ceil(Number(waitMs) / 1000));
  const script = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    `$procs = @(Get-Process -Name '${match.image}' -ErrorAction SilentlyContinue ${filter})`,
    'if ($procs.Count -eq 0) { "RESULT=not-running"; return }',
    '$first = $procs[0].Id',
    'foreach ($p in $procs) { try { [void]$p.CloseMainWindow() } catch {} }',
    `for ($i = 0; $i -lt ${seconds}; $i++) { Start-Sleep -Seconds 1; if (-not (Get-Process -Id $first -ErrorAction SilentlyContinue)) { "RESULT=closed;PID=$first"; return } }`,
    'foreach ($p in $procs) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {} }',
    'Start-Sleep -Seconds 1',
    'if (Get-Process -Id $first -ErrorAction SilentlyContinue) { "RESULT=failed;PID=$first" } else { "RESULT=forced;PID=$first" }',
  ].join('; ');

  const out = await new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: (seconds + 20) * 1000 },
      (error, stdout) => {
        if (error) return reject(new Error(`关闭失败：${error.message}`));
        resolve(String(stdout ?? ''));
      });
  });

  const pidMatch = /PID=(\d+)/.exec(out);
  const resultMatch = /RESULT=([a-z-]+)/.exec(out);
  const result = resultMatch?.[1] ?? 'failed';
  if (result === 'failed') throw new Error(`关不掉（PID ${pidMatch?.[1] ?? '?'}）：可能是游戏没响应，请手动关`);
  return { ok: true, app, result, pid: pidMatch ? Number(pidMatch[1]) : null };
}

/**
 * 用 WMI 脱离 DSH 进程树启动程序（关 DSH 不会把它带走）。
 *
 * 已经在跑就直接返回 `{ alreadyRunning: true }`，**不重复启动** ——
 * 重复启动会弹 “Another instance is already running”，什么也做不了。
 * @param {string} app 白名单里的名字
 */
export async function launchApp(app) {
  const target = APPS[app];
  if (!target) throw new Error(`不在白名单：${app}（可选：${Object.keys(APPS).join('、')}）`);

  const match = RUNNING_MATCH[app];
  if (match) {
    const running = await findRunningPid(match);
    if (running) {
      return {
        ok: true,
        alreadyRunning: true,
        target,
        pid: running.pid,
        processName: running.processName,
        title: running.title,
      };
    }
  }

  await new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-Target', target], { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0 && out.includes('OK')) resolve();
      else reject(new Error(`${out.trim() || err.trim() || `exit ${code}`}`));
    });
  });
  return { ok: true, alreadyRunning: false, target };
}
