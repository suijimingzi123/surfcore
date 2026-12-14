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
const DETECT = path.join(REPO, 'scripts', 'detect-tiles.py');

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

/**
 * 找出当前「可部署格」（需要先在游戏里选中干员，格子会变绿）。
 * 返回屏幕绝对坐标，可直接交给 mouse_control 点击。
 */
export async function gameTiles({ window: winTitle = '明日方舟' } = {}) {
  // 2026-11-19：优先用 worker 的 ImageGrab（抓屏幕）——游戏失焦时 screenshot.exe 的
  // PrintWindow 会抓到游戏自己的"模糊版"，绿格直接认不出。worker 不可用才退回截图。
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
    png = path.join(os.tmpdir(), `dsh-tiles-${Date.now()}.png`);
    const shot = await run(SHOT, [winTitle, png, '0', '95']);
    const m = shot.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
    if (!m) throw new Error(`找不到游戏窗口：${shot.out.trim()}`);
    [, , wx, wy, ww, wh] = m;
    if (Number(ww) >= 1920) throw new Error('截图回退到整屏，说明游戏窗口没找到');
  }

  const jsonPath = png.replace(/\.png$/, '.json');
  const det = await run(PY, [DETECT, png, jsonPath]);
  if (det.code !== 0) throw new Error(`识别失败：${det.err.trim() || det.out.trim()}`);
  const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const tiles = j.tiles.map((t, i) => ({
    n: i + 1,
    x: Number(wx) + t.x,
    y: Number(wy) + t.y,
    w: t.w,
    h: t.h,
  }));
  try { fs.unlinkSync(png); } catch {}
  try { fs.unlinkSync(jsonPath); } catch {}
  return { ok: true, window: { x: Number(wx), y: Number(wy), w: Number(ww), h: Number(wh) }, count: tiles.length, tiles, tileSize: [j.tile_w, j.tile_h] };
}
