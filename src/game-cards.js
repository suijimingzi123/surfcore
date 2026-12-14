// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';

import { capture } from './game-buttons.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-cards.js —— 认「底部卡槽里每张卡是什么职业」（2026-11-24）。
 *
 * 主人教的：
 *   · 卡片左上角是**白底 + 黑图标**的职业图标（白色梯形，黑色职业字）；
 *   · **费用够 → 亮、不够 → 暗**（同一张图）⇒ 只能比形状，不能比亮度；
 *   · 9 种：先锋/近卫/重装/狙击/术师/医疗/辅助/特种 + **召唤物**（障碍物也是它）。
 *
 * 判据在 scripts/detect-class.py（纯图像 + 9 张模板，零模型）：
 *   底部图标行（y 625~702）→ 局部归一化 → 多尺度模板匹配 → 取全部命中 → 46px NMS
 *   → 分数 ≥ 0.75 报职业（召唤物放宽到 0.68）。
 *   实测：真战斗画面 13 张全对（含最右那张召唤物/道具卡）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const SCRIPT = path.join(REPO, 'scripts', 'detect-class.py');

function run(bin, args, timeout = 60000) {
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
 * 认卡片职业。
 * @returns {Promise<{ok:boolean, cards:Array, window?:object, png?:string, error?:string}>}
 *   cards[i] = {class, score, x, y, scx, scy}  —— x/y 是窗口内像素，scx/scy 是屏幕绝对坐标
 */
export async function detectCards({ title = '明日方舟' } = {}) {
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
  const cards = (j.cards ?? []).map((c) => ({
    ...c,
    // 点击点取图标中心再往下一点（卡片中心 ≈ 图标 y + 35）
    scx: wx + c.x + 15,
    scy: wy + c.y + 35,
  }));
  return { ok: true, cards, note: j.note, window: { x: wx, y: wy, w: cap.w, h: cap.h }, png };
}
