// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { workerGrab } from './worker-client.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const FIND = path.join(REPO, 'scripts', 'find-ready.py');

function run(bin, args, timeout = 90000) {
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

/** 找出所有「技能已就绪」的按钮（绿色 READY 条 + 红色爆发图标）的屏幕坐标。
 *  2026-11-19：优先用 worker 的 ImageGrab 抓屏幕（PrintWindow 失焦时是糊的）。
 *  ⚠️ 这个键**只属于当前点中的那个已部署干员**：用它之前必须先点中目标干员，
 *  而且别在这之后去点未部署的干员（右边这个键不会跟着变，会开错人的技能）。 */
export async function gameSkills({ window: winTitle = '明日方舟' } = {}) {
  let png;
  let wx;
  let wy;
  let ww;
  let wh;
  const grabbed = await workerGrab().catch(() => null);
  if (grabbed?.path) {
    png = grabbed.path;
    ({ x: wx, y: wy, w: ww, h: wh } = grabbed.window);
  } else {
    png = path.join(os.tmpdir(), `dsh-ready-${Date.now()}.png`);
    const shot = await run(SHOT, [winTitle, png, '0', '95']);
    const m = shot.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
    if (!m || Number(m[4]) >= 1920) throw new Error('没找到游戏窗口');
    [, , wx, wy, ww, wh] = m;
  }
  const det = await run(PY, [FIND, png]);
  const line = det.out.split('\n').map((l) => l.trim()).filter(Boolean).pop();
  let j;
  try { j = JSON.parse(line); } catch { throw new Error(`识别失败：${det.out.trim().slice(0, 120)}`); }
  const skills = (j.skills || []).map((s, i) => ({ n: i + 1, x: wx + s.x, y: wy + s.y }));
  return { ok: true, count: skills.length, skills, window: { x: wx, y: wy, w: ww, h: wh } };
}
