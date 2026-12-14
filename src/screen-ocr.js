// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const TESS = 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
import { ensureFocus } from './win-focus.js';

function run(bin, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    const t = setTimeout(() => { try { p.kill(); } catch {} reject(new Error('timeout')); }, timeoutMs);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/**
 * 常见误识别纠正（MAA 的 ocrReplace 那套）。
 * 游戏 UI 里字形相近的中文特别容易被认成别的字，先把这些补回来再匹配关键字。
 */
const OCR_REPLACE = [
  [/千员/g, '干员'],
  [/端未|端木/g, '终端'],
  [/编以|编风/g, '编队'],
  [/任分|任夯/g, '任务'],
  [/基逢|基速/g, '基建'],
  [/仓序|仓车/g, '仓库'],
  [/采构/g, '采购'],
  [/开始瞬醒|开始映醒/g, '开始唤醒'],
];

function normalize(text) {
  let t = String(text ?? '').replace(/\s+/g, '');
  for (const [re, to] of OCR_REPLACE) t = t.replace(re, to);
  return t;
}

const SHOT_TITLES = ['明日方舟', '鹰角启动器', 'Arknights'];

/**
 * 读屏上（窗口内）的文字，返回每行的文字 + 屏幕坐标。
 *
 * 2026-11-17 改：
 *   - 默认 --psm 11（稀疏文本）。psm 6 在游戏 UI 上会把整句话读成乱码，实测差别很大。
 *   - region：只读一块区域（窗口比例 [x,y,w,h]），字更大更准，也更快。
 *   - keywords：只回这些关键字命中的行（先过 ocrReplace 纠错），认字优先、坐标兜底。
 *   - quality：平均置信度 + 是否"读得很糊"，上层据此报"看不清"而不是把乱码丢给模型。
 *
 * @param {object} o
 * @param {string} [o.window] 窗口标题（默认自动找方舟/启动器）
 * @param {string} [o.lang] OCR 语言
 * @param {number} [o.maxLines] 最多返回几行
 * @param {number} [o.psm] Tesseract psm（默认 11）
 * @param {number[]} [o.region] 只读这块区域，窗口比例 [x,y,w,h]
 * @param {string[]} [o.keywords] 只回命中的行
 */
export async function readScreen({
  window: winTitle = '',
  lang = 'chi_sim_best+eng',
  maxLines = 40,
  psm = 11,
  region = null,
  keywords = null,
  image = null,
  rect = null,
} = {}) {
  // image：直接读一张已有的图（不再截屏）；rect 是它在屏幕上的位置，用来换算绝对坐标
  let img;
  let sx = 0;
  let sy = 0;
  let w = 0;
  let h = 0;
  let nw = 0;
  let nh = 0;
  let fullScreen = false;
  const ownImage = !image;

  if (image) {
    if (!fs.existsSync(image)) throw new Error(`图不存在：${image}`);
    img = image;
    sx = Number(rect?.x ?? 0);
    sy = Number(rect?.y ?? 0);
    w = nw = Number(rect?.w ?? 0);
    h = nh = Number(rect?.h ?? 0);
    if (!nw || !nh) throw new Error('传了 image 就必须带 rect {x,y,w,h}，否则坐标没法换算');
  } else {
    // 2026-11-18：游戏失焦会画成高斯模糊 → 抓到的图 OCR 0 段。先抢焦点。
    if (winTitle) {
      await ensureFocus(winTitle).catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
    }
    const titles = winTitle ? [winTitle] : SHOT_TITLES;
    let shot = null;
    let m = null;
    img = path.join(os.tmpdir(), `dsh-ocr-${Date.now()}.png`);
    for (const t of titles) {
      shot = await run(SHOT, [t, img, '0', '95']);
      const mm = shot.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (mm && !(Number(mm[4]) >= 1920 && Number(mm[5]) >= 1080) && fs.existsSync(img)) { m = mm; break; }
    }
    if (!m) {
      // 找不到游戏/启动器窗口 → 退而 OCR 整屏（桌面、其他软件也能读）
      shot = await run(SHOT, ['__full__', img, '0', '95']);
      m = shot.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (m && fs.existsSync(img)) fullScreen = true;
    }
    if (!m) throw new Error(`截图失败: ${(shot.err || shot.out).trim().slice(0, 160)}`);
    const parsed = m.map((v, i) => (i >= 2 ? Number(v) : v));
    sx = parsed[2]; sy = parsed[3]; w = parsed[4]; h = parsed[5]; nw = parsed[6]; nh = parsed[7];
  }
  const kx = w / nw;
  const ky = h / nh;

  // 只读一块区域（比例 → 像素），OCR 前裁出来放大，字会清楚很多
  let ox = 0;
  let oy = 0;
  let cw = nw;
  let ch = nh;
  let src = img;
  const outBase = img.replace(/\.png$/i, '');
  if (Array.isArray(region) && region.length === 4) {
    const [rx, ry, rw, rh] = region;
    ox = Math.max(0, Math.round(rx * nw));
    oy = Math.max(0, Math.round(ry * nh));
    cw = Math.max(8, Math.min(nw - ox, Math.round(rw * nw)));
    ch = Math.max(8, Math.min(nh - oy, Math.round(rh * nh)));
  }

  // 小窗口（720x480 这种）字太小 → 先放大再 OCR。3x 又慢又糊，2x 是速度和准确率的折中。
  const upscale = cw < 520 ? 3 : (cw < 1000 ? 2 : 1);
  let ocrImg = src;
  if (upscale > 1 || ox || oy) {
    const big = img.replace(/\.png$/i, `-x${upscale}-${ox}-${oy}.png`);
    const prep = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'scripts', 'ocr-prep.py');
    const r = await run(PY, [prep, img, big, String(ox), String(oy), String(cw), String(ch), String(upscale)], 60000);
    if (r.code === 0 && fs.existsSync(big)) ocrImg = big;
  }
  await run(TESS, [ocrImg, outBase, '-l', lang, '--psm', String(psm), 'tsv'], 120000);
  const tsv = fs.readFileSync(`${outBase}.tsv`, 'utf8').replace(/\r/g, '');
  const rows = tsv.split('\n').map((l) => l.split('\t'));
  const header = rows.shift();
  const idx = Object.fromEntries(header.map((n, i) => [n, i]));
  const lines = new Map();
  for (const r of rows) {
    if (r.length < 12) continue;
    const text = (r[idx.text] ?? '').trim();
    if (!text) continue;
    const level = Number(r[idx.level]);
    if (level !== 5) continue;
    const key = `${r[idx.block_num]}-${r[idx.par_num]}-${r[idx.line_num]}`;
    const left = Number(r[idx.left]); const top = Number(r[idx.top]);
    const width = Number(r[idx.width]); const height = Number(r[idx.height]);
    const conf = Number(r[idx.conf]);
    const cur = lines.get(key) ?? { text: [], left, top, right: left + width, bottom: top + height, confs: [] };
    cur.text.push(text);
    cur.left = Math.min(cur.left, left);
    cur.top = Math.min(cur.top, top);
    cur.right = Math.max(cur.right, left + width);
    cur.bottom = Math.max(cur.bottom, top + height);
    cur.confs.push(conf);
    lines.set(key, cur);
  }

  const all = [...lines.values()].map((l) => {
    const raw = l.text.join(' ').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '');
    const conf = Math.round(l.confs.reduce((a, b) => a + b, 0) / l.confs.length);
    return {
      text: raw,
      norm: normalize(raw),
      x: Math.round(sx + ((ox + (l.left + l.right) / 2 / upscale)) * kx),
      y: Math.round(sy + ((oy + (l.top + l.bottom) / 2 / upscale)) * ky),
      w: Math.round((l.right - l.left) / upscale * kx),
      h: Math.round((l.bottom - l.top) / upscale * ky),
      conf,
    };
  }).filter((l) => l.text.length > 0);

  // 只把"像话的行"交出去：长度≥2、置信度≥45、并且含 2 个以上汉字或 3 个以上字母。
  // 游戏 UI 里全是图标和花纹，不过滤的话模型会看到 15 行乱码。原始行数放 quality 里备查。
  const isReal = (l) => l.norm.length >= 2 && l.conf >= 45 && (/[\u4e00-\u9fff]{2}/.test(l.norm) || /[A-Za-z]{3}/.test(l.norm));
  const solid = all.filter((l) => l.norm.length >= 2);
  const clean = solid.filter(isReal);
  const meanConf = solid.length ? Math.round(solid.reduce((a, l) => a + l.conf, 0) / solid.length) : 0;
  const readable = clean.filter((l) => l.conf >= 60).length;
  // 糊不糊看"像话的行"：一片图标噪声里只要有两句清楚的台词，就不算瞎
  const lowConfidence = clean.length === 0 || readable === 0;

  let result = clean;
  if (Array.isArray(keywords) && keywords.length) {
    const kws = keywords.map((k) => normalize(k)).filter(Boolean);
    // 关键字在**全部行**里找（含低分屏噪），找到就是找到
    result = all.filter((l) => l.norm.length >= 2 && kws.some((k) => l.norm.includes(k)));
  }

  if (ownImage) { try { fs.unlinkSync(img); } catch {} }
  try { fs.unlinkSync(`${outBase}.tsv`); } catch {}
  try { fs.unlinkSync(ocrImg); } catch {}
  return {
    ok: true,
    window: { x: sx, y: sy, w, h },
    shot: { nw, nh },
    fullScreen,
    region: Array.isArray(region) ? { ox, oy, cw, ch } : null,
    quality: { meanConf, readable, lines: solid.length, clean: clean.length, lowConfidence },
    lines: result.slice(0, maxLines),
  };
}
