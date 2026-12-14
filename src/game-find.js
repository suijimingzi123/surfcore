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
const FIND = path.join(REPO, 'scripts', 'find-text.py');
const DIFF = path.join(REPO, 'scripts', 'imgdiff.py');
import { ensureFocus } from './win-focus.js';
import { clickAt } from './game-input.js';

function run(bin, args, timeout = 120000) {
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

async function shot(file) {
  const r = await run(SHOT, ['明日方舟', file, '0', '95']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m || Number(m[4]) >= 1920) throw new Error('没找到游戏窗口');
  return { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) };
}

async function diff(a, b) {
  const r = await run(PY, [DIFF, a, b]);
  const n = Number(r.out.trim().split('\n').pop());
  return Number.isFinite(n) ? n : 0;
}

/** 按文字找按钮并点击（截图会顺带把游戏窗口激活，避免点到别的窗口上）。 */
export async function tapText(query, { verify = true } = {}) {
  const { findText } = await import('./screen-find.js');
  const f = await findText(query, { title: '明日方舟' });
  if (!f.ok) return { ok: false, reason: f.error, hint: f.hint, query, ms: f.ms };

  await ensureFocus('明日方舟').catch(() => {});
  const { clickAt } = await import('./game-input.js');
  await clickAt(f.x, f.y);
  await sleep(800);

  let changed = null;
  if (verify) {
    const before = f.image;
    const after = path.join(os.tmpdir(), `dsh-find-after-${Date.now()}.png`);
    try {
      const win = await shot(after);
      changed = await diff(before, after);
      void win;
    } catch {}
    try { fs.unlinkSync(after); } catch {}
  }
  return { ok: true, query, text: f.text, conf: f.conf, x: f.x, y: f.y, changed, ms: f.ms };
}

