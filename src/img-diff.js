// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const DIFF = path.join(REPO, 'scripts', 'imgdiff.py');

/** 两张图的差异度（0~1，越大差得越多）。点完按钮用它判断"画面到底动没动"。 */
export async function diffImages(a, b, timeout = 30000) {
  if (!a || !b) return null;
  return new Promise((resolve) => {
    const p = spawn(PY, [DIFF, a, b], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('error', () => resolve(null));
    const t = setTimeout(() => { try { p.kill(); } catch {} resolve(null); }, timeout);
    p.on('close', () => {
      clearTimeout(t);
      const n = Number(out.trim().split('\n').pop());
      resolve(Number.isFinite(n) ? n : null);
    });
  });
}
