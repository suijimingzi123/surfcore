// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { capture } from './game-buttons.js';
import { ensureFocus } from './win-focus.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * screen-find.js —— 用 RapidOCR 找屏幕上的字（2026-11-18）。
 *
 * 为什么换：登录界面的「开始唤醒」四个字清清楚楚，Tesseract 却说"没找到"，
 * 同一个按钮 RapidOCR 读到 conf=0.998。之前的 `game_tap_text` 就是被 Tesseract 卡死的。
 *
 * 代价：一次 9~12 秒（CPU）。所以只用于"必须认字"的场合（找按钮、读关键文字），
 * 高频判断走 game_screen（模板投票，1 秒）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const RAPID = path.join(REPO, 'scripts', 'ocr-rapid.py');

function run(bin, args, timeout = 120000) {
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

/**
 * 读一屏的文字（带坐标）。
 * @param {object} o
 * @param {string} [o.png] 复用已截好的图；不传就现截
 * @returns {Promise<{ok:boolean, items:Array, image:string, rect:object|null, ms:number, error?:string}>}
 */
export async function readTextRapid({ png = null, title = '明日方舟', minConf = 0.5 } = {}) {
  const t0 = Date.now();
  let img = png;
  let rect = null;
  if (!img) {
    // 2026-11-18：游戏失焦会把自己画成高斯模糊，抓到的图 OCR 一段都读不出（实测 0 段 vs 32 段）。
    // 所以"看屏幕"之前必须先把它拿到前台。
    await ensureFocus(title).catch(() => {});
    await new Promise((r) => setTimeout(r, 250));
    const cap = await capture(title);
    img = cap.png;
    rect = { x: cap.x, y: cap.y, w: cap.w, h: cap.h };
  }
  const outJson = path.join(REPO, 'state', `rapid-${Date.now()}.json`);
  const r = await run(PY, [RAPID, img, '-', String(minConf), outJson]);
  let items = [];
  try {
    const d = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    items = (d.items ?? []).map((it) => ({
      text: it.text,
      norm: String(it.text).replace(/\s+/g, ''),
      conf: it.conf,
      x: it.cx,
      y: it.cy,
      box: it.box,
      rx: it.rx,
      ry: it.ry,
    }));
    fs.unlinkSync(outJson);
  } catch {
    return { ok: false, items: [], image: img, rect, ms: Date.now() - t0, error: (r.err || r.out).trim().slice(0, 120) || 'RapidOCR 没输出' };
  }
  // OCR 坐标是"相对于图"的；如果图是现截的，转成屏幕绝对坐标
  if (rect) {
    for (const it of items) {
      it.x = rect.x + it.x;
      it.y = rect.y + it.y;
    }
  }
  return { ok: true, items, image: img, rect, ms: Date.now() - t0 };
}

/** 在屏幕文字里按名字找（子串匹配，忽略空格）。 */
export async function findText(query, opts = {}) {
  const want = String(query ?? '').replace(/\s+/g, '');
  const r = await readTextRapid(opts);
  if (!r.ok) return { ok: false, error: `读屏失败：${r.error}`, image: r.image, ms: r.ms };
  const hit = r.items
    .filter((it) => it.norm.length >= 1 && (it.norm.includes(want) || want.includes(it.norm)))
    .sort((a, b) => b.conf - a.conf)[0];
  if (!hit) {
    return {
      ok: false,
      error: `没找到「${query}」`,
      hint: r.items.length ? `屏幕上读到：${r.items.slice(0, 8).map((i) => i.text).join(' / ')}` : '一个字都没读到',
      items: r.items,
      image: r.image,
      ms: r.ms,
    };
  }
  return { ok: true, text: hit.text, x: hit.x, y: hit.y, conf: hit.conf, items: r.items, image: r.image, ms: r.ms };
}
