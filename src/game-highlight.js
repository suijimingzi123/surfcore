// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';

import { capture } from './game-buttons.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-highlight.js —— 「教学高光框 + 指示图标」识别（2026-11-21）。
 *
 * 主人教的：教学关里游戏会用**一圈白色高光框**标出"点这里"（四角带小刻度、中间空），
 * 旁边还常有一支**白色指示图标**指着目标。这些是 UI 叠加层，跟画面内容无关。
 * 之前她把这圈白框当成背景，没认出来 → 这个模块专门找它。
 *
 * 判据在 scripts/find-highlight.py（纯图像、零模型）：
 *   近白像素 → 连通块 → 方形(0.6~1.75) + 够大(70~360) + 中空(fill<0.32) + 落在地图带。
 *   实测：教学截图命中 1 个框（954,425,175×166），普通战斗截图 0 个误报。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const SCRIPT = path.join(REPO, 'scripts', 'find-highlight.py');

function run(bin, args, timeout = 30000) {
  return new Promise((resolve) => {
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
 * 找教学高光框和指示图标。
 * @returns {Promise<{ok:boolean, frames:Array, pointers:Array, window?:object, png?:string, error?:string}>}
 *   frames[].cx/cy 是**图片像素**；scx/scy 是**屏幕绝对坐标**（可直接交给 mouse_control 点）
 */
export async function findHighlight({ title = '明日方舟' } = {}) {
  let cap;
  try {
    cap = await capture(title);
  } catch (e) {
    return { ok: false, error: `截图失败：${e?.message ?? e}` };
  }
  const png = cap?.png;
  if (!png) return { ok: false, error: '截图失败：没有文件' };
  const r = await run(PY, [SCRIPT, png]);
  const line = r.out.split('\n').map((s) => s.trim()).filter(Boolean).pop();
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    return { ok: false, error: `识别失败：${(r.err || r.out).trim().slice(0, 160)}` };
  }
  const wx = Number(cap.x ?? 0);
  const wy = Number(cap.y ?? 0);
  const frames = (j.frames ?? []).map((f) => ({ ...f, scx: wx + f.cx, scy: wy + f.cy }));
  const rings = (j.rings ?? []).map((g) => ({ ...g, scx: wx + g.cx, scy: wy + g.cy }));
  const pointers = (j.pointers ?? []).map((p) => ({ ...p, scx: wx + p.cx, scy: wy + p.cy }));
  return { ok: true, bright: j.bright, frames, rings, pointers, window: { x: wx, y: wy, w: cap.w, h: cap.h }, png };
}
