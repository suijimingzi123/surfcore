// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import { readScreen } from './screen-ocr.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CAPTURE_PS1 = path.join(ROOT, 'scripts', 'screen-capture.ps1');
const VLM_URL = process.env.LOCAL_VLM_URL || 'http://127.0.0.1:8080/v1/chat/completions';
const CONFIG_PATH = path.join(ROOT, 'config.json');

/** 线上的视觉配置（config.json → vision）。没配就退回本地模型。 */
function visionConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
    const v = JSON.parse(raw)?.vision;
    return v && v.enabled !== false && v.apiKey ? v : null;
  } catch {
    return null;
  }
}

/** 调线上视觉（OpenAI 兼容，图片走 data URI）。 */
async function askOnline(imagePath, prompt, maxTokens, v) {
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const models = [v.model, v.fallbackModel].filter(Boolean);
  let lastErr;
  for (const model of models) {
    try {
      const r = await fetch(v.baseUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${v.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
          ] }],
          max_tokens: maxTokens,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(Number(v.timeoutMs) || 45000),
      });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j?.error?.message ?? `HTTP ${r.status}`);
      const text = String(j.choices?.[0]?.message?.content ?? '').trim();
      if (!text) throw new Error('空回答');
      return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('线上视觉失败');
}
const DEFAULT_MODEL = process.env.LOCAL_VLM_MODEL || 'qwen';

export const MODES = {
  quick: { maxWidth: 480, maxTokens: 70, hint: '一眼看整体：这是什么界面、在干什么，30字内。' },
  fine: { maxWidth: 760, maxTokens: 160, hint: '仔细看：屏幕上有什么、关键文字和数据是什么，尽量准确。' },
  game: { maxWidth: 320, maxTokens: 20, hint: '游戏正在发生什么？一句话，24字内，只说关键信息（在打架/在选卡/读条/弹窗）。' },
  loading: { maxWidth: 760, maxTokens: 50, hint: '这是加载界面。读出进度百分比和任何提示文字，50字内。' },
  read: { maxWidth: 1200, maxTokens: 200, hint: '只输出你从画面里读到的文字：窗口标题、按钮、数字、正文关键行。不要描述，不要推测，读不清就写读不清。' },
};

/** 截屏（可裁剪区域），返回图片路径。 */
export function capture({ x = 0, y = 0, w = 0, h = 0, maxWidth = 640, out } = {}) {
  const file = out || path.join(os.tmpdir(), `dsh-screen-${Date.now()}.jpg`);
  const region = w > 0 && h > 0;
  // ⚠️ 2026-12-04：**不要再用 scripts/screen-capture.ps1 抓屏**。
  // Windows Defender / Kaspersky 的 AMSI 会把它判成恶意脚本并直接拒绝执行：
  //   "This script contains malicious content and has been blocked by your antivirus software."
  // （PowerShell 里 CopyFromScreen 是间谍软件的典型动作。）
  // 编译版 screenshot.exe 不被拦，所以统一走它；区域裁剪用 crop.ps1（纯图像处理，不触发）。
  const bin = process.env.DSH_SCREENSHOT_EXE || 'D:\\llama\\tools\\screenshot.exe';
  const shotWidth = region ? Math.max(1600, Number(maxWidth) || 0) : Number(maxWidth) || 640;
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(bin)) { reject(new Error(`截图工具不存在：${bin}（可用环境变量 DSH_SCREENSHOT_EXE 指定）`)); return; }
    const p = spawn(bin, ['__full__', file, String(shotWidth), '80'], { windowsHide: true });
    let outText = '';
    p.stdout.on('data', (d) => { outText += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      const m = outText.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (code !== 0 || !m || !fs.existsSync(file)) {
        reject(new Error(`截图失败: ${outText.trim() || code}`));
        return;
      }
      if (!region) { resolve(file); return; }
      const screenW = Math.max(1, Number(m[4]));
      const imgW = Math.max(1, Number(m[6]));
      const sc = imgW / screenW;   // 图片相对屏幕的缩放比
      const cx = Math.max(0, Math.round(x * sc));
      const cy = Math.max(0, Math.round(y * sc));
      const cw = Math.max(8, Math.round(w * sc));
      const ch = Math.max(8, Math.round((h) * sc));
      const cropped = file.replace(/\.jpg$/i, `-crop${Date.now()}.jpg`);
      const cp = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'crop.ps1'),
        '-In', file, '-Out', cropped, '-X', String(cx), '-Y', String(cy), '-W', String(cw), '-H', String(ch)], { windowsHide: true });
      cp.on('error', () => resolve(file));
      cp.on('close', (c2) => resolve(c2 === 0 && fs.existsSync(cropped) ? cropped : file));
    });
  });
}

/** 一次调用：找到窗口客户端区并截图，返回图片路径。失败则退回全屏。 */
const GAME_TITLES = ['明日方舟', '鹰角启动器', 'Arknights'];

export async function captureGameWindow({ maxWidth = 640, titles = GAME_TITLES, out } = {}) {
  let lastErr;
  for (const t of titles) {
    try { return await captureWindow({ title: t, maxWidth, out }); } catch (e) { lastErr = e; }
  }
  throw lastErr ?? new Error('没找到游戏窗口');
}

export function captureWindow({ title = '明日方舟', maxWidth = 640, out } = {}) {
  const exe = path.join(ROOT, '..', '..', '..', 'llama', 'tools', 'screenshot.exe');
  const bin = fs.existsSync(exe) ? exe : (process.env.SURFCORE_SCREENSHOT || 'screenshot.exe');
  const file = out || path.join(os.tmpdir(), `dsh-game-${Date.now()}.jpg`);
  return new Promise((resolve, reject) => {
    const p = spawn(bin, [title, file, String(maxWidth), '80'], { windowsHide: true });
    let outText = '';
    p.stdout.on('data', (d) => { outText += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      const m = outText.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (code === 0 && m && fs.existsSync(file)) {
        const meta = { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]), nw: Number(m[6]), nh: Number(m[7]) };
        // 没找到窗口时 screenshot.exe 会回退整屏，这不算命中
        if (meta.w >= 1920 && meta.h >= 1080) reject(new Error('窗口未找到（回退整屏）'));
        else resolve({ file, meta });
      } else reject(new Error(`游戏截图失败: ${outText.trim() || code}`));
    });
  });
}

/** 找到窗口区域（客户端区），返回 {x,y,w,h}。 */
export function findWindow(title = '明日方舟', clientArea = true) {
  const args = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'find-window.ps1'), '-Title', title];
  if (clientArea) args.push('-ClientArea');
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', args, { windowsHide: true });
    let outText = '';
    p.stdout.on('data', (d) => { outText += d.toString(); });
    p.on('error', reject);
    p.on('close', () => {
      const m = outText.match(/OK\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
      if (m) resolve({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) });
      else reject(new Error(`没找到窗口：${title}（${outText.trim()}）`));
    });
  });
}

const frameCache = new Map(); // key: mode+region → { hash, at, result }

/**
 * 视觉总开关（开关面板「视觉」= config.vision.enabled）。
 * 2026-11-20 主人要求：视觉是**一整套**——
 *   开 → 线上（配了 apiKey 走智谱）→ 没配就走本地 8080；
 *   关 → **整套关闭**，直接报错，绝不偷偷回落到本地模型。
 * （以前关掉线上会静默改用本地，本地没跑就变成"视觉已关闭（线上关了、本地也没跑）"，
 *   看起来像 bug，其实是开关语义不清。）
 */
function visionDisabled() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw)?.vision?.enabled === false;
  } catch {
    return false;   // 读不到配置按"开"处理
  }
}

async function askVlm(imagePath, prompt, maxTokens) {
  if (visionDisabled()) throw new Error('视觉已关（开关面板「视觉」关闭中；要看字请用 screen_ocr）');
  const v = visionConfig();
  if (v) {
    const t0 = Date.now();
    const online = await askOnline(imagePath, prompt, maxTokens, v);
    return { text: online, ms: Date.now() - t0 };
  }
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const body = {
    model: DEFAULT_MODEL,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
      ],
    }],
    max_tokens: maxTokens,
    stream: false,
  };
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(VLM_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
  } catch {
    throw new Error('视觉开着，但本地模型(127.0.0.1:8080)没在跑：先运行 D:\\llama\\start-vlm.cmd；只想读字用 screen_ocr');
  }
  if (!r.ok) throw new Error(`本地视觉服务 ${r.status}`);
  const j = await r.json();
  const text = j.choices?.[0]?.message?.content ?? '';
  return { text: String(text).trim(), ms: Date.now() - t0 };
}

/**
 * 看屏幕。
 * @param {object} opts
 * @param {'quick'|'fine'} [opts.mode]
 * @param {{x:number,y:number,w:number,h:number}} [opts.region] 只看某块区域
 * @param {string} [opts.question] 自定义问题
 */
export async function look({ mode = 'quick', region, question, window: winTitle } = {}) {
  const m = MODES[mode] ?? MODES.quick;
  let r = region ?? {};
  let file;
  let meta = null;
  if (mode === 'game' && !region) {
    const cap = winTitle ? await captureWindow({ title: winTitle, maxWidth: 480 }) : await captureGameWindow({ maxWidth: 480 });
    file = cap.file;
    meta = cap.meta;
  } else {
    file = await capture({ x: r.x ?? 0, y: r.y ?? 0, w: r.w ?? 0, h: r.h ?? 0, maxWidth: m.maxWidth });
  }
  let upscaleSmall = false;
  if (region && region.w > 0 && region.w < 480) {
    try {
      const big = file.replace(/\.jpg$/i, '-up.png');
      const cropPs = path.join(ROOT, 'scripts', 'crop.ps1');
      const r = await new Promise((resolve) => {
        const pr = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', cropPs, '-In', file, '-Out', big, '-X', '0', '-Y', '0', '-W', String(m.meta?.nw ?? region.w), '-H', String(m.meta?.nh ?? region.h), '-Scale', '4'], { windowsHide: true });
        pr.on('close', (code) => resolve(code === 0 && fs.existsSync(big)));
      });
      if (r) { file = big; upscaleSmall = true; }
    } catch {}
  }
  const prompt = question?.trim() || m.hint;
  const cacheKey = `${mode}:${region ? `${region.x},${region.y},${region.w},${region.h}` : 'full'}`;
  let hash = '';
  try { hash = crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex'); } catch {}
  const hit = frameCache.get(cacheKey);
  const started = Date.now();
  if (hit && hash && hit.hash === hash && Date.now() - hit.at < 20000) {
    try { fs.unlinkSync(file); } catch {}
    return { ...hit.result, cached: true, totalMs: Date.now() - started };
  }
  const { text, ms } = await askVlm(file, prompt, m.maxTokens);
  const total = Date.now() - started;
  let ocrLines = null;
  try { fs.unlinkSync(file); } catch {}
  const result = { ok: true, mode, text, visionMs: ms, totalMs: total, region: region ?? null, meta, ocrLines };
  if (hash) frameCache.set(cacheKey, { hash, at: Date.now(), result });
  return result;
}
