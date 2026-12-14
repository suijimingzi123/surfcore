// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const VLM = 'http://127.0.0.1:8080/v1/chat/completions';
const TITLES = ['明日方舟', '鹰角启动器'];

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

async function capture({ window: winTitle = '', maxWidth = 0 } = {}) {
  const img = path.join(os.tmpdir(), `dsh-loc-${Date.now()}.png`);
  const titles = winTitle ? [winTitle] : TITLES;
  for (const t of titles) {
    const r = await run(SHOT, [t, img, String(maxWidth), '90']);
    const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
    if (m && Number(m[4]) < 1920 && fs.existsSync(img)) {
      return { img, rect: { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) }, iw: Number(m[6]), ih: Number(m[7]) };
    }
  }
  // 整屏兜底
  const r = await run(SHOT, ['__full__', img, String(maxWidth), '90']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/);
  if (!m) throw new Error('截图失败');
  return { img, rect: { x: 0, y: 0, w: Number(m[4]), h: Number(m[5]) }, iw: Number(m[6]), ih: Number(m[7]), full: true };
}

async function askNormalized(imgPath, description, hint = '') {
  const b64 = fs.readFileSync(imgPath).toString('base64');
  const prompt = [
    `在图中找到「${description}」。只输出它的中心点归一化坐标，格式必须严格是：x,y`,
    'x、y 都是 0~1 之间的小数（x 横向、y 纵向）。不要解释，不要加单位。',
    hint,
  ].filter(Boolean).join('\n');
  const r = await fetch(VLM, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'qwen', messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } }] }], max_tokens: 30, temperature: 0, stream: false }),
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error(`VLM ${r.status}`);
  const j = await r.json();
  const text = String(j.choices?.[0]?.message?.content ?? '');
  const mm = text.match(/(\d+(?:\.\d+)?)\s*[,，]\s*(\d+(?:\.\d+)?)/);
  if (!mm) throw new Error(`模型没给坐标：${text.slice(0, 40)}`);
  const x = Number(mm[1]);
  const y = Number(mm[2]);
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new Error(`坐标越界：${text.slice(0, 40)}`);
  return { x, y, raw: text.trim() };
}

function crop(imgPath, { x, y, w, h }) {
  const out = imgPath.replace(/\.png$/i, `-crop-${Math.round(x)}-${Math.round(y)}.png`);
  const ps = path.join(REPO, 'scripts', 'crop.ps1');
  return run('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, '-In', imgPath, '-Out', out, '-X', String(x), '-Y', String(y), '-W', String(w), '-H', String(h)], 60000)
    .then((r) => (r.code === 0 && fs.existsSync(out) ? out : null));
}

/**
 * 两段式定位：整图粗定位 → 裁剪放大再定位 → 屏幕绝对坐标。
 * @param {{description:string, window?:string}} opts
 */
export async function locate({ description, window: winTitle = '' } = {}) {
  const shot = await capture({ window: winTitle, maxWidth: 0 });
  const coarse = await askNormalized(shot.img, description);
  const cx = coarse.x * shot.rect.w;
  const cy = coarse.y * shot.rect.h;

  // 裁一块 360x360（以粗定位为中心），放大后可读性更好
  const box = 360;
  const cw = Math.min(box, shot.rect.w);
  const ch = Math.min(box, shot.rect.h);
  const left = Math.max(0, Math.min(shot.rect.w - cw, cx - cw / 2));
  const top = Math.max(0, Math.min(shot.rect.h - ch, cy - ch / 2));
  let refined = null;
  const cropped = await crop(shot.img, { x: left, y: top, w: cw, h: ch });
  if (cropped) {
    try {
      const fine = await askNormalized(cropped, description, '这是从大图裁出来的一块，只在块内定位。');
      refined = { x: left + fine.x * cw, y: top + fine.y * ch };
    } catch {}
  }

  const chosen = refined ?? { x: cx, y: cy };
  return {
    ok: true,
    screen: { x: Math.round(shot.rect.x + chosen.x), y: Math.round(shot.rect.y + chosen.y) },
    coarse: { x: Math.round(shot.rect.x + cx), y: Math.round(shot.rect.y + cy) },
    refined: refined ? { x: Math.round(shot.rect.x + refined.x), y: Math.round(shot.rect.y + refined.y) } : null,
    rect: shot.rect,
    raw: { coarse: coarse.raw },
  };
}
