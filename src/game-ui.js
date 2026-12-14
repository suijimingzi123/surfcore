// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';
﻿import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const MOUSE = 'D:\\llama\\tools\\mouse.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const DIFF = path.join(REPO, 'scripts', 'imgdiff.py');
import { ensureFocus } from './win-focus.js';
import { clickAt } from './game-input.js';

/** 固定 UI 元素：相对窗口比例（跟分辨率无关）。 */
export const UI = {
  跳过: [0.911, 0.133],
  自动: [0.845, 0.133],
  暂停: [0.955, 0.055],
  倍速: [0.915, 0.055],
};

function run(bin, args, timeout = 60000) {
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function windowRect(title = '明日方舟') {
  const png = path.join(os.tmpdir(), `dsh-ui-${Date.now()}.png`);
  const r = await run(SHOT, [title, png, '0', '80']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m || Number(m[4]) >= 1920) throw new Error('没找到游戏窗口');
  return { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]), png };
}

async function diff(a, b) {
  const r = await run(PY, [DIFF, a, b]);
  const n = Number(r.out.trim().split('\n').pop());
  return Number.isFinite(n) ? n : 0;
}

/**
 * 点固定 UI 元素，并验证画面有没有变化；没变就微调位置重试。
 */
export async function clickUi(name, { verify = true, tries = 5 } = {}) {
  const rel = UI[name];
  if (!rel) throw new Error(`没有这个 UI：${name}（可用：${Object.keys(UI).join('、')}）`);
  const r = await windowRect();
  const baseX = r.x + rel[0] * r.w;
  const baseY = r.y + rel[1] * r.h;

  const before = path.join(os.tmpdir(), `dsh-before-${Date.now()}.png`);
  await run(SHOT, ['明日方舟', before, '0', '80']);

  await ensureFocus('明日方舟').catch(() => {});   // 点之前先把游戏拿到前台
  const offsets = [[0, 0], [-10, 0], [10, 0], [0, -8], [0, 8], [-16, -10], [16, 10], [-6, 6]];
  const attempts = [];
  for (let i = 0; i < Math.min(tries, offsets.length); i++) {
    const [dx, dy] = offsets[i];
    const x = Math.round(baseX + dx);
    const y = Math.round(baseY + dy);
    await clickAt(x, y);
    await sleep(700);
    if (!verify) return { ok: true, name, x, y, attempts, verified: false };
    const after = path.join(os.tmpdir(), `dsh-after-${Date.now()}.png`);
    await run(SHOT, ['明日方舟', after, '0', '80']);
    const d = await diff(before, after);
    attempts.push({ x, y, diff: d });
    if (d > 0.012) {
      try { fs.unlinkSync(before); fs.unlinkSync(after); } catch {}
      return { ok: true, name, x, y, diff: d, attempts, verified: true };
    }
  }
  return { ok: false, name, attempts, hint: '点了几个位置画面都没变化，可能按钮不在这块或当前界面不允许操作' };
}
