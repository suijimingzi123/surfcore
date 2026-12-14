// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';

import { capture } from './game-buttons.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-enemies.js —— 敌情检索（2026-11-19 原型）。
 *
 * 主人给的战场知识：
 *   · 红色三角/框 = 入侵点（敌人出生处；第一次出现右侧会弹敌人信息）
 *   · 蓝门 = 保护目标（敌人进去顶部蓝色数字减少，清空 = 战斗失败）
 *   · **敌人路径是固定的** → 认出「入侵点 + 蓝门」就能对上路线，不用追着敌人算。
 *
 * 判据都在 scripts/detect-enemies.py（纯图像，零模型）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const SCRIPT = path.join(REPO, 'scripts', 'detect-enemies.py');

function run(bin, args, timeout = 30000) {
  return new Promise((resolve) => {
    // PYTHONPATH 必须带 D:\llama\pycv —— cv2/numpy 装在那儿，不带就 ModuleNotFoundError: cv2
    const p = spawn(bin, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONPATH: 'D:\\llama\\pycv', PYTHONIOENCODING: 'utf-8' },
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    const t = setTimeout(() => { try { p.kill(); } catch {} resolve({ code: -1, out, err: 'timeout' }); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/**
 * 认入侵点和蓝门。
 * @returns {Promise<{ok:boolean, spawns:Array, gates:Array, window?:object, png?:string, error?:string}>}
 *   spawns/gates 里每项：{x,y,w,h,cx,cy,area,fill,hollow}（图片像素），另附屏幕绝对坐标 scx/scy
 */
export async function detectEnemies({ title = '明日方舟' } = {}) {
  let cap;
  try {
    cap = await capture(title);
  } catch (error) {
    return { ok: false, spawns: [], gates: [], error: `截图失败：${error?.message ?? error}` };
  }
  const r = await run(PY, [SCRIPT, cap.png]);
  let j;
  try {
    j = JSON.parse(r.out.trim().split('\n').pop());
  } catch {
    return { ok: false, spawns: [], gates: [], png: cap.png, error: `检索脚本没输出：${(r.err || r.out).trim().slice(0, 160)}` };
  }
  if (!j.ok) return { ok: false, spawns: [], gates: [], png: cap.png, error: j.error };
  const abs = (c) => ({ ...c, scx: cap.x + c.cx, scy: cap.y + c.cy });
  return {
    ok: true,
    spawns: (j.spawns ?? []).map(abs),
    gates: (j.gates ?? []).map(abs),
    spawnCandidates: j.spawn_candidates,
    gateCandidates: j.gate_candidates,
    window: { x: cap.x, y: cap.y, w: cap.w, h: cap.h },
    png: cap.png,
  };
}
