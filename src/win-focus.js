// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';

/**
 * 窗口焦点（2026-11-17）——为什么需要它：
 *   mouse.exe 用 SendInput 发的是【屏幕绝对坐标】，窗口被别的窗口挡住时，
 *   点击会落到挡在上面的那个窗口上（今天就是这么"点歪"的）。
 *   所以任何要点击游戏的地方，都得先把窗口抢到前台。
 */

const FOCUS = 'D:\\llama\\tools\\focus.exe';

function run(args, timeout = 15000) {
  return new Promise((resolve) => {
    const p = spawn(FOCUS, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    const t = setTimeout(() => { try { p.kill(); } catch {} resolve({ code: -1, out, err: 'timeout' }); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/** 只读窗口客户区矩形（不抢焦点）。 */
export async function windowRect(title = '明日方舟') {
  const r = await run([title, 'rect']);
  const m = r.out.match(/RECT\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
}

/** 把窗口抢到前台。 */
export async function ensureFocus(title = '明日方舟') {
  const r = await run([title]);
  const m = r.out.match(/OK\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m) return { ok: false, hint: (r.err || '').trim().slice(0, 120) };
  return { ok: true, x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
}

/** 点落在游戏窗口里才抢焦点（别的窗口的点一律不动焦点）。 */
export async function focusIfInside(title, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, skipped: 'no-coords' };
  const rect = await windowRect(title);
  if (!rect) return { ok: false, skipped: 'no-window' };
  const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
  if (!inside) return { ok: false, skipped: 'outside' };
  return ensureFocus(title);
}
