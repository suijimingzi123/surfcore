// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const STAGE = path.join(REPO, 'scripts', 'stage-lib.py');

function run(bin, args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    const t = setTimeout(() => { try { p.kill(); } catch {} reject(new Error('timeout')); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/** 查关卡地图（MAA 数据集，按 stageId / 代号取），返回文字棋盘。 */
export async function gameMap(query) {
  const r = await run(PY, [STAGE, String(query)]);
  const line = r.out.split('\n').map((l) => l.trim()).filter(Boolean).pop();
  let j;
  try { j = JSON.parse(line); } catch { throw new Error(`查询失败：${r.out.trim().slice(0, 120) || r.err.trim().slice(0, 120)}`); }
  if (!j.ok) throw new Error(j.error || '没找到关卡');
  return j;
}
