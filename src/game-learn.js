// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { capture, loadManifest } from './game-buttons.js';
import { classifyScreen } from './game-screen.js';
import { ensureFocus } from './win-focus.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-learn.js —— 运行时写入（2026-11-17 补）。
 *
 * 之前的毛病：她只能"记住这是什么界面"（界面库里的特征向量），
 * **记不住"这一步该点哪"** —— 布局表只有我手跑脚本才会写。
 *
 * 现在补两条写入路径：
 *   1. teachButton(name)  ：把「当前鼠标位置」或「指定坐标」记成某个按钮，写进布局表（按窗口比例）
 *   2. teachScreen(name)  ：把当前画面记成一个界面（OCR 文字 + 尺寸），以后 game_screen 能认
 *
 * 写入前会校验：必须真的在游戏窗口里；比例必须在 0~1；同名会被覆盖（带 .bak 备份）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const LAYOUT_DIR = path.join(REPO, 'assets', 'game', 'layouts');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const OCR = path.join(REPO, 'scripts', 'ocr-rapid.py');

function run(bin, args, timeout = 60000) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    const t = setTimeout(() => { try { p.kill(); } catch {} resolve({ code: -1, out, err: 'timeout' }); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/** 当前鼠标位置（屏幕绝对坐标）。 */
export async function cursorPos() {
  const ps = 'Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.Cursor]::Position; "$($p.X) $($p.Y)"';
  const r = await run('powershell.exe', ['-NoProfile', '-Command', ps], 15000);
  const m = r.out.trim().match(/(-?\d+)\s+(-?\d+)/);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

function layoutPath(screen) {
  const safe = String(screen).replace(/[\\/:*?"<>|]/g, '_');
  return path.join(LAYOUT_DIR, `${safe}.json`);
}

function readLayout(screen) {
  const p = layoutPath(screen);
  try {
    let raw = fs.readFileSync(p, 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return { path: p, data: JSON.parse(raw) };
  } catch {
    return { path: p, data: { note: `由 game_teach 在运行时创建`, buttons: {} } };
  }
}

function writeLayout(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (fs.existsSync(p)) {
    try { fs.copyFileSync(p, p.replace(/\.json$/, `.bak-${Date.now()}.json`)); } catch {}
  }
  fs.writeFileSync(p, JSON.stringify(data, null, 1), 'utf8');
}

/**
 * 教一个按钮的位置。
 * @param {string} name 按钮名（编队/任务/…）
 * @param {object} o
 * @param {number} [o.x] 屏幕绝对坐标；不传就用当前鼠标位置
 * @param {number} [o.y]
 * @param {string} [o.screen] 所属界面；不传就自动认，认不出用 `auto-<宽>x<高>`
 */
export async function teachButton(name, { x, y, screen = null } = {}) {
  const cap = await capture('明日方舟');
  if (cap.w < 8 || cap.h < 8) throw new Error('没找到游戏窗口');

  let pos = { x, y };
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
    pos = await cursorPos();
    if (!pos) throw new Error('拿不到鼠标位置');
  }
  const inside = pos.x >= cap.x && pos.x < cap.x + cap.w && pos.y >= cap.y && pos.y < cap.y + cap.h;
  if (!inside) {
    throw new Error(`坐标 (${pos.x},${pos.y}) 不在游戏窗口内（窗口 ${cap.x},${cap.y} ${cap.w}x${cap.h}）——先指到游戏里再教`);
  }

  let scr = screen;
  if (!scr) {
    const c = await classifyScreen({ png: cap.png }).catch(() => null);
    scr = c && c.kind !== '看不懂' ? c.kind : `auto-${cap.w}x${cap.h}`;
  }

  const rx = Number(((pos.x - cap.x) / cap.w).toFixed(4));
  const ry = Number(((pos.y - cap.y) / cap.h).toFixed(4));
  const { path: p, data } = readLayout(scr);
  const old = data.buttons?.[name]?.ratio ?? null;
  data.ref = [cap.w, cap.h];
  data.buttons = data.buttons ?? {};
  data.buttons[name] = { ratio: [rx, ry], size: data.buttons?.[name]?.size ?? null, from: 'taught', at: new Date().toISOString() };
  writeLayout(p, data);
  return { ok: true, screen: scr, name, ratio: [rx, ry], old, file: p, window: { x: cap.x, y: cap.y, w: cap.w, h: cap.h } };
}

/** 把当前画面记成一个界面（名字 + 尺寸 + OCR 文字），以后能认。 */
export async function teachScreen(name, { note = '' } = {}) {
  await ensureFocus('明日方舟').catch(() => {});
  await new Promise((r) => setTimeout(r, 250));
  const cap = await capture('明日方舟');
  if (cap.w < 8 || cap.h < 8) throw new Error('没找到游戏窗口');

  const outJson = path.join(REPO, 'state', `teach-ocr-${Date.now()}.json`);
  const r = await run(PY, [OCR, cap.png, '-', '0.55', outJson], 120000);
  let texts = [];
  try {
    const d = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    texts = d.items.map((it) => it.text).slice(0, 40);
    fs.unlinkSync(outJson);
  } catch {}

  const { path: p, data } = readLayout(name);
  data.note = note || data.note || `由 game_teach_screen 在运行时创建`;
  data.ref = [cap.w, cap.h];
  data.screen = { name, size: [cap.w, cap.h], texts, at: new Date().toISOString() };
  data.buttons = data.buttons ?? {};
  writeLayout(p, data);
  return { ok: true, name, size: [cap.w, cap.h], texts: texts.length, sample: texts.slice(0, 8), file: p };
}

/** 界面库里有啥（给她看自己学了多少）。 */
export function learnedSummary() {
  try {
    const files = fs.readdirSync(LAYOUT_DIR).filter((f) => f.endsWith('.json') && !f.includes('.bak-'));
    return files.map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(LAYOUT_DIR, f), 'utf8').replace(/^\uFEFF/, ''));
      return { screen: f.replace(/\.json$/, ''), buttons: Object.keys(d.buttons ?? {}).length, texts: (d.screen?.texts ?? []).length };
    });
  } catch {
    return [];
  }
}
