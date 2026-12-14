// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readScreen } from './screen-ocr.js';
import { workerGrab } from './worker-client.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-buttons.js —— MAA 式「每个按钮一个 ROI」的逐块识别（2026-11-17）。
 *
 * 为什么不用 OCR：方舟的「编队/干员/终端」是花纹字，Tesseract 放大 4 倍也读不出来
 * （实测 psm 7/11 都只吐 `ion`、`于大`、`Pa3`）。MAA 对这类按钮也是靠模板，不是靠认字。
 *
 * 做法：
 *   - assets/game/buttons.json 里每个按钮写一条：模板图 + ROI（窗口比例）+ 别名；
 *   - 匹配走 scripts/match-multiscale.py（多尺度 + 只在 ROI 里找）；
 *   - ROI 是比例，所以窗口变大变小都不用重拍 —— 只有游戏改版/换皮肤才需要。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const MATCH = path.join(REPO, 'scripts', 'match-multiscale.py');
const ASSETS = path.join(REPO, 'assets', 'game');
const MANIFEST = path.join(ASSETS, 'buttons.json');
/** 每个窗口尺寸的实测比例（标定一次，之后纯算术）。 */
const CALIB = path.join(REPO, 'state', 'ui-calibration.json');

/** 多尺度搜索的尺度表：0.9~1.1 覆盖 ±10% 的窗口/渲染差异。 */
const SCALES = '0.90,0.95,0.99,1.03,1.08';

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

export function loadManifest() {
  let raw = fs.readFileSync(MANIFEST, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  return JSON.parse(raw);
}

/** 截一张游戏窗口（客户区），返回图 + 窗口矩形。
 *  2026-11-19：优先让常驻 worker 用 **ImageGrab 抓屏幕区域**——游戏失焦时
 *  screenshot.exe 的 PrintWindow 抓到的是游戏自己的"模糊版"（实测清晰度 10.4 vs 屏幕 3173.5），
 *  OCR 会一段都读不出。worker 不可用时才退回 screenshot.exe。 */
export async function capture(title = '明日方舟') {
  try {
    const g = await workerGrab();
    if (g?.path) {
      return { png: g.path, x: g.window.x, y: g.window.y, w: g.window.w, h: g.window.h };
    }
  } catch {}
  const png = path.join(os.tmpdir(), `dsh-gb-${Date.now()}-${Math.floor(Math.random() * 1000)}.png`);
  const r = await run(SHOT, [title, png, '0', '85']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m) throw new Error(`截图失败：${(r.err || r.out).trim().slice(0, 160)}`);
  return { png, x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) };
}

/** 大厅布局表（主人 2026-11-17 亲手标注的框，坐标自动提取）——点按钮的第一依据。 */
const LAYOUT_DIR = path.join(ASSETS, 'layouts');

/**
 * 从布局表里取某个按钮的比例。
 * 文件名 = 界面名（大厅.json / 任务面板.json …），和 classifyScreen 返回的名字一致 ——
 * 2026-11-17 踩过：教按钮写进「大厅.json」、点击却读「lobby.json」，两份表改一份不生效。
 */
/** 读某个界面的布局表（运行时教进来的东西都在这里）。 */
function readLayout(screen = '大厅') {
  const safe = String(screen).replace(/[\\/:*?"<>|]/g, '_');
  try {
    let raw = fs.readFileSync(path.join(LAYOUT_DIR, `${safe}.json`), 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function layoutRatio(name, screen = '大厅') {
  const safe = String(screen).replace(/[\\/:*?"<>|]/g, '_');
  for (const f of [`${safe}.json`]) {
    try {
      let raw = fs.readFileSync(path.join(LAYOUT_DIR, f), 'utf8');
      if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
      const j = JSON.parse(raw);
      const hit = j?.buttons?.[name]?.ratio;
      if (Array.isArray(hit)) return hit;
    } catch {}
  }
  return null;
}

async function matchOne(png, tplFile, roi) {  const args = [MATCH, png, path.join(ASSETS, tplFile), '720', SCALES];
  if (roi) args.push(roi.join(','));
  const r = await run(PY, args, 40000);
  const line = r.out.trim().split('\n').pop();
  try {
    return JSON.parse(line);
  } catch {
    return { score: 0, error: (r.err || r.out).trim().slice(0, 120) };
  }
}

/** 这个界面上有哪些按钮（名字列表）。 */
export function listButtons(screen = '大厅') {
  const mf = loadManifest();
  const sc = mf.screens?.[screen];
  if (!sc) return [];
  return Object.keys(sc.buttons ?? {});
}

function resolveName(screen, name) {
  const mf = loadManifest();
  const sc = mf.screens?.[screen];
  const wanted = String(name ?? '').replace(/\s+/g, '');
  const hit = Object.entries(sc?.buttons ?? {}).find(([k, v]) =>
    k === wanted || (v.aliases ?? []).some((a) => a === wanted || a.includes(wanted) || wanted.includes(a)));
  if (hit) return { key: hit[0], def: hit[1], screen: sc };

  // 2026-11-17 修的坑：运行时教进来的按钮只写在布局表里，名字表（buttons.json）没有，
  // 于是「教了却点不到」。这里补一条：布局表里有名字，也认。
  const lay = readLayout(screen);
  const taught = lay?.buttons?.[wanted];
  if (taught?.ratio) {
    return {
      key: wanted,
      def: { center: taught.ratio, templ: null, roi: null, taught: true },
      screen: sc ?? { threshold: 0.7 },
    };
  }

  const known = [...new Set([...Object.keys(sc?.buttons ?? {}), ...Object.keys(lay?.buttons ?? {})])];
  if (!sc && !known.length) return { error: `没有「${screen}」这个界面的按钮表（有：${Object.keys(mf.screens ?? {}).join('、')}）` };
  return { error: `「${screen}」上没有叫「${name}」的按钮（有：${known.join('、') || '（空）'}）` };
}

/** 点之前确认一下：按比例算出来的那个点上，图案对不对得上（只在 verify=true 时用）。 */
async function verifyButtonAt(cap, def, key) {
  const cx = def.center?.[0] ?? 0.5;
  const cy = def.center?.[1] ?? 0.5;
  const roi = [Math.max(0, cx - 0.07), Math.max(0, cy - 0.09), 0.14, 0.18];
  const res = await matchOne(cap.png, def.templ, roi);
  const score = res?.score ?? 0;
  return { ok: score >= 0.55, score, how: `按比例算的位置上模板 ${score}` };
}

/** 读/写「这个窗口尺寸下每个按钮的实测比例」。 */
export function loadCalibration() {
  try {
    let raw = fs.readFileSync(CALIB, 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveCalibration(all) {
  fs.mkdirSync(path.dirname(CALIB), { recursive: true });
  fs.writeFileSync(CALIB, JSON.stringify(all, null, 1), 'utf8');
}

/**
 * 标定当前窗口尺寸：把每个按钮模板在大厅里找一遍，记下**实测**比例。
 *
 * 为什么需要它：方舟的布局是固定的、位置是相对的，但不是严格等比 ——
 * 720×480 量出来「任务」在 (0.597, 0.754)，1512×832 实测是 (0.615, 0.774)。
 * 差 2% 看着小，落在按钮边缘就会点空。所以每个新尺寸标一次，之后所有按钮都是纯算术（0 毫秒）。
 */
export async function calibrate({ screen = '大厅', title = '明日方舟', png = null } = {}) {
  const mf = loadManifest();
  const sc = mf.screens?.[screen];
  if (!sc) return { ok: false, error: `没有「${screen}」这个界面` };
  const cap = png ? { png, x: 0, y: 0, w: 0, h: 0 } : await capture(title);
  if (!cap.w || !cap.h) return { ok: false, error: '标定需要知道窗口尺寸：别传 png，让我自己截' };

  const sig = `${cap.w}x${cap.h}`;
  const ratios = {};
  const report = [];
  for (const [name, def] of Object.entries(sc.buttons ?? {})) {
    const res = await matchOne(cap.png, def.templ, def.roi);
    const score = res?.score ?? 0;
    if (score >= 0.55) {
      ratios[name] = [Number((res.x / cap.w).toFixed(4)), Number((res.y / cap.h).toFixed(4)), score];
      report.push(`${name} ${score} → (${res.x},${res.y})`);
    } else {
      report.push(`${name} ✗ ${score}`);
    }
  }
  const all = loadCalibration();
  all[sig] = { at: new Date().toISOString(), screen, ratios };
  saveCalibration(all);
  return { ok: true, sig, count: Object.keys(ratios).length, report, png: cap.png };
}

function calibrated(sig, name) {
  const c = loadCalibration()[sig];
  const hit = c?.ratios?.[name];
  return Array.isArray(hit) ? [hit[0], hit[1]] : null;
}

/**
 * 在截图上定位一个按钮。
 *
 * 认字优先、模板兜底（2026-11-17 主人问「为什么不两个一起认」）：
 *   1. 先在 ROI 里 OCR 找这个名字 —— 认字是**位置无关**的，换窗口、换皮肤、按钮挪了都还认得；
 *      只在这个小框里 OCR 也比整屏准（字被放大 3 倍）。
 *   2. OCR 认不出来（「编队/干员」那种花纹字确实认不出，实测只吐 `ion`/`于大`）再用模板。
 * 返回里的 method 会说清是靠哪一路认出来的。
 *
 * @param {string} name 按钮名/别名
 * @param {object} o
 * @param {string} [o.screen] 界面名（默认 大厅）
 * @param {boolean} [o.useOcr] 关掉认字（默认开）
 * @param {string} [o.png] 复用已截好的图（一次截屏问多个按钮时用）
 */
export async function locateButton(name, { screen = '大厅', title = '明日方舟', png = null, useOcr = true, geometry = true, verify = false } = {}) {
  const r = resolveName(screen, name);
  if (r.error) return { ok: false, error: r.error, name };

  const cap = png ? { png, x: 0, y: 0, w: 0, h: 0 } : await capture(title);
  const thresh = r.screen.threshold ?? 0.75;

  // 0) 几何优先（主人 2026-11-17 点破的那层道理）：
  //    方舟的界面是固定模板，按钮在窗口里的**相对位置永远不变**，变的只是动画和进度。
  //    所以只要知道"现在在大厅"，按钮坐标 = 窗口矩形 × 固定比例，一毫秒算出来，跟分辨率无关。
  //    模板/认字只留着做"点之前确认一下"（verify）或"我认不出这个界面"时的兜底。
  if (geometry && cap.w > 8) {
    const sig = `${cap.w}x${cap.h}`;
    const ratio = calibrated(sig, r.key) ?? layoutRatio(r.key, screen) ?? r.def.center;
    if (Array.isArray(ratio)) {
      const x = Math.round(cap.x + ratio[0] * cap.w);
      const y = Math.round(cap.y + ratio[1] * cap.h);
      const method = calibrated(sig, r.key) ? 'pos-calibrated' : (layoutRatio(r.key, screen) ? 'pos-layout' : 'pos');
      if (!verify) return { ok: true, name: r.key, x, y, score: 1, method, png: cap.png };
      const check = await verifyButtonAt(cap, r.def, r.key);
      return { ok: true, name: r.key, x, y, score: check.score, method, verified: check.ok, how: check.how, png: cap.png };
    }
  }

  if (!r.def.templ) {
    return { ok: false, name: r.key, error: `「${r.key}」只有比例、没有模板：用 verify=false 或先标定`, hint: '它是运行时教进来的，位置靠比例就够' };
  }

  // 1) 认字
  if (useOcr && r.def.roi) {
    try {
      const words = [r.key, ...(r.def.aliases ?? [])].map((w) => String(w).replace(/\s+/g, '')).filter(Boolean);
      const ocr = await readScreen({
        window: title,
        image: cap.png,
        rect: { x: cap.x, y: cap.y, w: cap.w, h: cap.h },
        region: r.def.roi,
        keywords: words,
        maxLines: 10,
      });
      const hit = (ocr.lines ?? []).filter((l) => l.conf >= 45).sort((a, b) => b.conf - a.conf)[0];
      if (hit) {
        return { ok: true, name: r.key, x: hit.x, y: hit.y, score: hit.conf / 100, method: 'ocr', text: hit.text, png: cap.png };
      }
    } catch {
      // OCR 挂了不影响模板兜底
    }
  }

  // 2) 模板
  const res = await matchOne(cap.png, r.def.templ, r.def.roi);
  if (!res || !Number.isFinite(res.score)) {
    return { ok: false, name: r.key, error: '匹配脚本出错', hint: res?.error };
  }

  // 2.5) 位置先验：窗口换个大小后，游戏的重采样会让 NCC 从 0.98 掉到 0.7，
  //      但命中点仍然落在该按钮上（实测偏 10~30px）。所以分数不够就看"是不是在它该在的地方"。
  let posOff = null;
  if (Array.isArray(r.def.center) && cap.w > 8) {
    const ex = (r.def.center[0] * cap.w) + cap.x;
    const ey = (r.def.center[1] * cap.h) + cap.y;
    const hx = cap.x + res.x;
    const hy = cap.y + res.y;
    const tol = (r.screen.posTolerance ?? 0.035) * cap.w;
    posOff = Math.round(Math.hypot(hx - ex, hy - ey));
    if (res.score < thresh && res.score >= 0.55 && posOff <= tol) {
      return { ok: true, name: r.key, x: Math.round(hx), y: Math.round(hy), score: res.score, method: 'tpl-weak', weak: true, offset: posOff, png: cap.png };
    }
  }

  if (res.score < thresh) {
    return {
      ok: false,
      name: r.key,
      score: res.score,
      error: `没在「${r.key}」该在的位置找到它（模板最高分 ${res.score}，门槛 ${thresh}${posOff != null ? `，偏了 ${posOff}px` : ''}；认字也没认出来）`,
      hint: '可能被弹窗挡住了、不在这个界面，或者游戏改版了要重拍模板',
      png: cap.png,
    };
  }
  return { ok: true, name: r.key, x: cap.x + res.x, y: cap.y + res.y, score: res.score, method: 'tpl', scale: res.scale, offset: posOff, png: cap.png };
}
