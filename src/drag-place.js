// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';

import { assertMouseAllowed } from './game-input.js';
import { withMouseLock } from './mouse-lock.js';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const MOUSE = 'D:\\llama\\tools\\mouse.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const CLASSIFY = path.join(REPO_ROOT, "scripts/classify-cursor.py");
const DIAMOND = path.join(REPO_ROOT, "scripts/find-deploy-diamond.py");
const WORKER = path.join(REPO_ROOT, "scripts/deploy-worker.py");
const CROP = path.join(REPO_ROOT, "scripts/crop.ps1");
const TESS = 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe';

const run = (bin, args, timeout = 60000) => new Promise((res, rej) => {
  const p = spawn(bin, args, { windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d.toString(); });
  p.stderr.on('data', (d) => { out += d.toString(); });
  p.on('error', rej);
  const t = setTimeout(() => { try { p.kill(); } catch {} rej(new Error('timeout')); }, timeout);
  p.on('close', () => { clearTimeout(t); res(out.trim()); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(path) {
  const out = await run(SHOT, ['明日方舟', path, '0', '95']);
  const m = out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  return m ? { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) } : null;
}

async function classify(cx, cy) {
  const out = await run(PY, [CLASSIFY, 'D:/1/dp.jpg', String(cx), String(cy), '55']);
  try { return JSON.parse(out.split('\n').pop()); } catch { return { label: 'none' }; }
}

// 纯像素快检：选干员时绿格亮着；放下后绿格消失；还在选朝向则红色「取消」按钮还在。
// 比 OCR 读「剩余可放置角色」快很多（省一次 PowerShell 裁剪 + Tesseract）。
const CHECK_PY = `
import numpy as np, cv2, json
img = cv2.imread(r'D:/1/dp.jpg')
if img is None:
    print(json.dumps({'ok': False}))
else:
    bgr = img.astype(np.int16)
    B,G,R = bgr[:,:,0], bgr[:,:,1], bgr[:,:,2]
    print(json.dumps({'ok': True,
        'green': int(((G>R+10)&(G>B+10)&(G>50)).sum()),
        'red': int(((R>140)&(R>G+60)&(R>B+60)).sum())}))
`;

async function checkPlaced() {
  try {
    const out = await run(PY, ['-c', CHECK_PY], 20000);
    const j = JSON.parse(out.trim().split('\n').pop());
    if (!j.ok) return null;
    return { green: j.green, red: j.red, placed: j.green < 1500 && j.red < 1800 };
  } catch { return null; }
}

/** 慢速兜底：读右下角「剩余可放置角色：N」（只在像素判断拿不准时用）。 */
async function readDeployCount(win) {
  try {
    const img = 'D:/1/count.png';
    const x = Math.round(win.w * 0.855);
    const y = Math.round(win.h * 0.77);
    await run('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CROP, '-In', 'D:/1/dp.jpg', '-Out', img, '-X', String(x), '-Y', String(y), '-W', '180', '-H', '45', '-Scale', '4'], 60000);
    if (!fs.existsSync(img)) return null;
    await run(TESS, [img, 'D:/1/count', '-l', 'eng', '--psm', '7'], 60000);
    const txt = fs.readFileSync('D:/1/count.txt', 'utf8').trim();
    const m = txt.match(/\d+/g);
    if (!m) return null;
    const n = Number(m[m.length - 1]);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

/** 选朝向：找白色菱形，从中心拖到对应方向的顶点（必须拖到边缘箭头处，拖不够不生效）。 */
async function directionDrag(t, dir) {
  let dp = null;
  let bx0 = null, by0 = null;
  try {
    await shot('D:/1/dp_dir.jpg');
    const region = [t.x - 320, t.y - 320, t.x + 320, t.y + 320];
    const out = await run(PY, [DIAMOND, 'D:/1/dp_dir.jpg', ...region.map(String)]);
    const j = JSON.parse(out.split('\n').pop());
    if (j.ok) {
      dp = { x: j.cx, y: j.cy };
      if (Array.isArray(j.bbox)) { bx0 = j.bbox[0]; by0 = j.bbox[1]; }
    }
  } catch {}
  if (!dp) dp = { x: t.x, y: t.y };   // 兜底：菱形中心就在格子上
  let dx = 242, dy = 206;
  if (bx0 !== null) {
    dx = Math.max(120, Math.min(340, dp.x - bx0)) + 12;
    dy = Math.max(100, Math.min(300, dp.y - by0)) + 12;
  }
  const D = { up: [0, -dy], down: [0, dy], left: [-dx, 0], right: [dx, 0] }[dir] ?? [0, -dy];
  // 分段平滑拖（瞬移可能不被识别）
  await run(MOUSE, ['down', String(dp.x), String(dp.y)]);
  await sleep(200);
  const STEPS = 10;
  for (let s = 1; s <= STEPS; s++) {
    const nx = Math.round(dp.x + (D[0] * s) / STEPS);
    const ny = Math.round(dp.y + (D[1] * s) / STEPS);
    await run(MOUSE, ['move', String(nx), String(ny)]);
    await sleep(24);
  }
  await sleep(300);
  await run(MOUSE, ['up', String(dp.x + D[0]), String(dp.y + D[1])]);
  return { dp, D };
}

// ---- 常驻 worker（2026-11-18：把整条部署压到 ~1 秒）----
// 进程和协议在 worker-client.js（2026-11-19 拆出去，抓图/OCR/暂停都共用同一个进程）。
import { workerSend, warmWorker } from './worker-client.js';

/** 用常驻 worker 部署（目标 ~1 秒）；拿不到结果返回 null，交给旧流程兜底。 */
async function workerDeploy({ card, tiles, dir = 'up', maxTries = 1 }) {
  const r = await workerSend({ cmd: 'deploy', card, tiles, dir, maxTries });
  if (!r || typeof r.ok !== 'boolean') return null;
  if (!Array.isArray(r.tried)) r.tried = [];
  r.ordered = tiles.length;
  if (!r.ok) r.hint = r.hint ?? `常驻 worker 没放上：${r.error ?? '未知原因'}`;
  return r;
}

/** 暂停/恢复（主人规则：每次行动前先暂停，干完再恢复；暂停时也能放干员和开技能）。 */
export async function pauseGame(action = 'status') {
  const cmd = action === 'status' ? 'pause_status' : action;
  return workerSend({ cmd });
}

/**
 * 用常驻 worker 里的 RapidOCR 读字（2026-11-19）。
 * 为什么：Tesseract 在方舟 UI 上只读得到 1/3 的行（同一帧 2 行 vs 13 行），
 * 主人的助手「整屏读不出字」就是它。RapidOCR 准，但冷启动 9~12 秒；
 * 放进常驻 worker 预热后 4~6 秒/屏。
 * @returns {Promise<null|{window:object, ms:number, lines:Array<{text,conf,x,y}>}>} x/y 是屏幕绝对坐标
 */
export async function ocrGame({ region = null, minConf = 0.5 } = {}) {
  const r = await workerSend({ cmd: 'ocr', region, minConf }, 60000);
  if (!r || !r.ok || !Array.isArray(r.items)) return null;
  const wx = r.window?.x ?? 0;
  const wy = r.window?.y ?? 0;
  return {
    window: r.window,
    ms: r.ms,
    lines: r.items.map((it) => ({
      text: it.text,
      conf: Math.round(it.conf * 100),
      x: wx + it.x,
      y: wy + it.y,
    })),
  };
}

// 预启动 worker：把 ~330ms 的 Python 冷启动挪到空闲时，别算进第一次 game_deploy。
warmWorker(3000);

/**
 * 把干员放到场上。
 *
 * 2026-11-18：优先走**常驻 worker**（一个 Python 进程里完成抓图/分析/鼠标，目标 ~1 秒）；
 * worker 拿不到结果时退回旧的多进程流程（慢但稳）。
 */
export async function dragPlace(opts) {
  assertMouseAllowed();   // 总闸：鼠标关了就不许拖
  return withMouseLock(async () => {
    try {
      const r = await workerDeploy({
        card: opts.card,
        tiles: opts.tiles,
        dir: opts.dir ?? 'up',
        maxTries: opts.maxTries ?? 1,
      });
      if (r) return r;
    } catch {}
    return dragPlaceInner(opts);
  }, 10000);
}

async function dragPlaceInner({ card, tiles, verify = true, prefer = 'inner', near = null, maxTries = 3, dir = 'up' }) {
  assertMouseAllowed();   // 总闸：鼠标关了就不许拖
  if (!card || !tiles?.length) throw new Error('需要 card 和 tiles');
  const win = await shot('D:/1/dp_warm.jpg');
  if (!win) throw new Error('找不到游戏窗口');

  // 排序：指定点优先按距离；否则优先靠场地中间的（"靠里"），最后才轮到边缘
  const cx = tiles.reduce((s, t) => s + t.x, 0) / tiles.length;
  const cy = tiles.reduce((s, t) => s + t.y, 0) / tiles.length;
  const ordered = [...tiles].sort((a, b) => {
    if (near) {
      const da = Math.hypot(a.x - near.x, a.y - near.y);
      const db = Math.hypot(b.x - near.x, b.y - near.y);
      return da - db;
    }
    if (prefer === 'inner') {
      const da = Math.hypot(a.x - cx, a.y - cy);
      const db = Math.hypot(b.x - cx, b.y - cy);
      return da - db;
    }
    if (prefer === 'outer') {
      const da = Math.hypot(a.x - cx, a.y - cy);
      const db = Math.hypot(b.x - cx, b.y - cy);
      return db - da;
    }
    return 0;
  });
  const attempts = ordered.slice(0, Math.max(1, Math.min(maxTries, ordered.length)));

  await sleep(120);
  await run(MOUSE, ['down', String(card.x), String(card.y)]);
  await sleep(240);
  await run(MOUSE, ['move', String(card.x - 15), String(card.y - 20)]);
  await sleep(160);

  const tried = [];
  for (const t of attempts) {
    await run(MOUSE, ['move', String(t.x), String(t.y)]);
    await sleep(150);
    await shot('D:/1/dp.jpg');
    const c = await classify(t.x - win.x, t.y - win.y);
    tried.push({ tile: t, label: c.label });
    if (c.label === 'green') {
      await sleep(120);
      await run(MOUSE, ['up', String(t.x), String(t.y)]);
      await sleep(650);   // 等「选朝向」界面出来
      await directionDrag(t, dir);
      await sleep(600);   // 等落地

      if (verify) {
        await shot('D:/1/dp.jpg');
        let chk = await checkPlaced();
        // 还红着 = 还在选朝向（方向没拖到位）→ 再拖一次
        if (chk && chk.red >= 1800) {
          await directionDrag(t, dir);
          await sleep(650);
          await shot('D:/1/dp.jpg');
          chk = await checkPlaced();
        }
        let placed;
        if (chk) {
          placed = chk.green < 1500 && chk.red < 1800;
        } else {
          // 像素判断拿不准 → 慢速兜底读计数（只在这一种情况下花 OCR 的钱）
          const cnt = await readDeployCount(win);
          placed = cnt !== null ? cnt < 10 : true;
        }
        if (placed) return { ok: true, placed: t, tried, ordered: ordered.length, dir, verifiedBy: chk ? 'pixels' : 'count' };
        // 没放上 → 试下一格
        if (tried.length >= attempts.length) break;
        await run(MOUSE, ['down', String(card.x), String(card.y)]);
        await sleep(180);
        await run(MOUSE, ['move', String(card.x - 15), String(card.y - 20)]);
        await sleep(140);
        continue;
      }
      return { ok: true, placed: t, tried, ordered: ordered.length, dir };
    }
  }
  await run(MOUSE, ['up', String(attempts[attempts.length - 1].x), String(attempts[attempts.length - 1].y)]);
  return {
    ok: false,
    placed: null,
    tried,
    ordered: ordered.length,
    hint: `试了 ${tried.length} 格（其中 ${tried.filter((t) => t.label === 'green').length} 格是绿的），但没能确认落地——多半是「选朝向」没拖到位（要拖到菱形边缘的箭头处）。先用 game_tiles 看一眼再试。`,
  };
}
