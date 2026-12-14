// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ensureFocus } from './win-focus.js';
import { withMouseLock } from './mouse-lock.js';

/**
 * game-input.js —— 鼠标操作的唯一出口（2026-11-17 事故后加的）。
 *
 * 事故：主人中午去洗澡，肥鱼**自己打开方舟并开始点**（还说"在加载下载内容"）。
 * 根因不是"她想玩"，是**开关根本没拦住**：
 *   - `control.mouseEnabled` 只在 `input-control.js` 里检查（即 `mouse_control` 工具走这条路）；
 *   - 但 `click_text` / `game_tap_text` / `game_click_ui` / `game_deploy`（drag-place）
 *     全都是**直接 spawn mouse.exe**，一条都没过检查；
 *   - `launch_app` 更是完全没门，随时能开游戏。
 * 于是"关掉鼠标"只关掉了 1/5 的路。
 *
 * 改法：所有点击/拖动必须先过这里。`mouseAllowed()` 每次现读 config.json，
 * 所以桌面开关一关，所有路径立刻停（不用重启——只要新代码加载后）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MOUSE = 'D:\\llama\\tools\\mouse.exe';

/** 鼠标总开关（每次现读配置，不缓存）。 */
export function mouseAllowed() {
  try {
    let raw = fs.readFileSync(path.join(REPO, 'config.json'), 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return JSON.parse(raw)?.control?.mouseEnabled !== false;
  } catch {
    return false; // 读不到配置就当"不允许"，宁可不动
  }
}

/** 不允许就抛错（带可执行提示）。 */
export function assertMouseAllowed() {
  if (!mouseAllowed()) {
    const err = new Error('鼠标控制已关闭（config.json → control.mouseEnabled=false）');
    err.code = 'mouse-disabled';
    err.hint = '桌面「一键开启鼠标」打开后才允许点击；这是主人设的闸。';
    throw err;
  }
}

function run(bin, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    const t = setTimeout(() => { try { p.kill(); } catch {} reject(new Error('timeout')); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/** 位置在游戏窗口里 → 先把窗口拿到前台（否则点到挡在前面的窗口上）。 */
async function ensureGameFront(x, y) {
  try {
    const { focusIfInside } = await import('./win-focus.js');
    await focusIfInside('明日方舟', x, y);
  } catch {}
}

/** 唯一的"点一下"。过闸 → 抢前台 → 点。 */
export async function clickAt(x, y) {
  assertMouseAllowed();
  // 互斥：同一时刻只允许一个"手"动鼠标（她、我、某个拖拽中，都算）
  await withMouseLock(async () => {
    await ensureGameFront(x, y);
    await run(MOUSE, ['click', String(Math.round(x)), String(Math.round(y))]);
  });
}

/** 拖拽/按住这类原始动作，也要过闸。 */
export async function mouseAction(...args) {
  assertMouseAllowed();
  return withMouseLock(() => run(MOUSE, args.map(String)));
}

export { ensureFocus };
