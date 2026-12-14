// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { launchApp } from './app-launcher.js';
import { readScreen } from './screen-ocr.js';
import { classifyScreen } from './game-screen.js';
import { clickAt } from './game-input.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-flow.js —— 「脚本化流程」：把等待、判定、点击全放进代码里，一次工具调用跑完。
 *
 * 为什么要有它（2026-11-17）：
 *   以前「开游戏」是让模型自己一步一探：截图 → 看 → 再截图 …… 20 分钟 21 次 OCR，
 *   还因为窗口被别的窗口挡着读到满屏乱码。MAA 的做法是 Task→Recognize→Action 的流水线，
 *   等待和重试都在引擎里，模型只发起一次。这里就是那个流水线的最小实现。
 *
 * 约定：所有坐标都是屏幕绝对坐标；判定靠 flow-probe.py（纯图像、零模型）。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const MOUSE = 'D:\\llama\\tools\\mouse.exe';
const FOCUS = 'D:\\llama\\tools\\focus.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const PROBE = path.join(REPO, 'scripts', 'flow-probe.py');
const DIFF = path.join(REPO, 'scripts', 'imgdiff.py');

const TITLE = '明日方舟';

/** 登录界面上「开始唤醒」的相对位置（窗口比例，跟分辨率无关）。 */
const LOGIN_BUTTON = [0.523, 0.727];
/** 登录界面能认出来的按钮文字（OCR 认到了就点文字，比死坐标准）。 */
const START_WORDS = ['开始唤醒', '开始游戏', '进入游戏', 'TAP TO START', '点击屏幕', '开始行动'];
/** 卡在公告/弹窗时才点这几个字（别的字一律不点，避免乱按）。 */
const DIALOG_WORDS = ['我知道了', '确认', '确定', '关闭', '跳过'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(bin, args, timeout = 60000) {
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

async function shot(title = TITLE) {
  const png = path.join(os.tmpdir(), `dsh-flow-${Date.now()}-${Math.floor(Math.random() * 1000)}.png`);
  const r = await run(SHOT, [title, png, '0', '80']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m) throw new Error(`截图失败：${(r.err || r.out).trim().slice(0, 160)}`);
  if (Number(m[4]) >= 1900 && title !== '__full__') throw new Error('没找到游戏窗口');
  return { png, x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) };
}

/** 把目标窗口拿到前台（点击必须这样，否则点的是挡在上面的那个窗口）。 */
async function focusWindow(title = TITLE) {
  const r = await run(FOCUS, [title], 15000);
  const m = r.out.match(/OK\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m) return { ok: false, hint: (r.err || '').trim().slice(0, 120) };
  return { ok: true, x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
}

async function probe(png) {
  const r = await run(PY, [PROBE, png], 30000);
  try {
    return JSON.parse(r.out.trim().split('\n').pop());
  } catch {
    throw new Error(`画面探针失败：${(r.err || r.out).trim().slice(0, 160)}`);
  }
}

async function diff(a, b) {
  const r = await run(PY, [DIFF, a, b], 30000);
  const n = Number(r.out.trim().split('\n').pop());
  return Number.isFinite(n) ? n : 0;
}

function mouseOn() {
  try {
    let raw = fs.readFileSync(path.join(REPO, 'config.json'), 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return JSON.parse(raw)?.control?.mouseEnabled !== false;
  } catch {
    return false;   // 和安全开关一致：读不到配置就当"不许动"（fail-closed）
  }
}

async function click(x, y) {
  await clickAt(x, y);
}

function matchWord(lines, words) {
  for (const w of words) {
    const hit = lines.find((l) => l.text.replace(/\s+/g, '').includes(w));
    if (hit) return { word: w, line: hit };
  }
  return null;
}

/**
 * 从「没开 / 登录界面 / 加载中」一路推进到主界面。
 * @param {object} o
 * @param {number} [o.timeoutMs] 总预算（默认 120 秒）
 * @param {boolean} [o.launch] 没有窗口时自动拉起（默认 true）
 * @param {boolean} [o.dryRun] 只判定不点击（默认 false）
 * @returns {Promise<{ok:boolean, code?:string, error?:string, hint?:string, steps:object[], state?:string}>}
 */
export async function gameStart({ title = TITLE, timeoutMs = 120000, launch = true, dryRun = false } = {}) {
  const steps = [];
  const t0 = Date.now();
  const deadline = t0 + Math.max(15000, timeoutMs);
  let lastKind = null;
  let lastPng = null;
  let idle = 0;
  let sawLogin = false;
  let stable = 0;
  let splashClicks = 0;

  if (!dryRun && !mouseOn()) {
    return {
      ok: false,
      code: 'mouse-disabled',
      error: '鼠标控制是关的（config.json → control.mouseEnabled=false）',
      hint: '桌面「一键开启鼠标」打开后再让我开游戏；现在点不了。',
      steps,
    };
  }

  while (Date.now() < deadline) {
    // 1) 窗口在不在
    let cap;
    try {
      cap = await shot(title);
    } catch (error) {
      if (!launch) {
        return { ok: false, code: 'no-window', error: error.message, hint: '游戏没开：先 launch_app 或手动打开', steps };
      }
      if (steps.some((s) => s.act === 'launch')) {
        await sleep(2500);
        continue;
      }
      const lr = await launchApp('明日方舟').then(() => ({ ok: true })).catch((e) => ({ ok: false, error: e?.message ?? String(e) }));
      steps.push({ at: Date.now() - t0, act: 'launch', ok: lr.ok, error: lr.error });
      await sleep(4000);
      continue;
    }

    // 2) 看画面（纯图像判定，不花模型 token）
    let p;
    try {
      p = await probe(cap.png);
    } catch (error) {
      return { ok: false, code: 'probe-failed', error: error.message, hint: '探针脚本出错，检查 scripts/flow-probe.py', steps };
    }

    const kind = p.kind;
    steps.push({ at: Date.now() - t0, act: 'probe', kind, mean: p.mean, dark: p.dark_ratio, button: p.button ? 1 : 0 });

    // 3) 只认大厅模板：别拿"看起来不像登录界面"当成功（启动画面会骗人）
    if (kind === 'login') { sawLogin = true; }

    // 4) 加载中：等（等待在代码里，不花模型步数）
    if (kind === 'loading') {
      lastKind = kind;
      idle++;
      if (idle > 100) {
        return { ok: false, code: 'loading-stuck', error: '一直在加载（150 秒以上没变化）', hint: '可能卡更新/网络断了，看一眼游戏窗口', steps };
      }
      await sleep(1500);
      continue;
    }

    // 5) 登录界面：点「开始唤醒」
    if (kind === 'login' || p.button) {
      idle = 0;
      let target = null;
      let how = '';
      const box = p.button;
      if (box) {
        target = { x: cap.x + box.cx, y: cap.y + box.cy };
        how = '识别到灰色按钮';
      } else {
        // OCR 认得出字就点字，认不出就按比例点（登录界面按钮位置是固定的）
        try {
          const r = await readScreen({ window: title, maxLines: 20 });
          const hit = matchWord(r.lines, START_WORDS);
          if (hit) {
            target = { x: hit.line.x, y: hit.line.y };
            how = `OCR「${hit.line.text}」conf=${hit.line.conf}%`;
          }
        } catch {}
        if (!target) {
          target = { x: cap.x + LOGIN_BUTTON[0] * cap.w, y: cap.y + LOGIN_BUTTON[1] * cap.h };
          how = '按窗口比例';
        }
      }

      if (dryRun) {
        steps.push({ at: Date.now() - t0, act: 'would-click', x: Math.round(target.x), y: Math.round(target.y), how });
        return { ok: true, code: 'dry-run', error: null, steps, cap: cap.png };
      }

      const f = await focusWindow(title);
      if (!f.ok) {
        return { ok: false, code: 'focus-failed', error: `窗口抢不到前台：${f.hint || ''}`, hint: '手动点一下游戏窗口再试', steps };
      }

      const before = cap.png;
      await click(target.x, target.y);
      await sleep(2500);
      let after;
      try { after = await shot(title); } catch { continue; }
      const d = await diff(before, after.png);
      steps.push({ at: Date.now() - t0, act: 'click', x: Math.round(target.x), y: Math.round(target.y), how, diff: d, ok: d > 0.01 });
      if (d <= 0.01) {
        idle++;
        if (idle >= 3) {
          return {
            ok: false,
            code: 'click-no-effect',
            error: '点了 3 次画面都没变',
            hint: '可能按钮位置变了或界面不允许点：给我一张截图我看看',
            steps,
            cap: after.png,
          };
        }
      }
      try { fs.unlinkSync(before); } catch {}
      try { fs.unlinkSync(after.png); } catch {}
      continue;
    }

    // 6) 不是登录也不是加载：先查是不是大厅，再处理"点一下继续"的启动画面
    idle++;
    lastPng = cap.png;
    // 大厅判定改用「按钮投票」（game-screen）：比单块大厅模板稳，窗口大小变了也认得出
    let scr = null;
    try {
      scr = await classifyScreen({ png: cap.png });
    } catch {}
    const score = scr?.kind === '大厅' ? (scr.score ?? 1) : 0;
    if (score >= 0.7 || scr?.kind === '大厅') {
      return { ok: true, code: 'reached', state: scr.summary, score, steps, cap: cap.png };
    }
    const lastStep = steps[steps.length - 1];
    if (lastStep && lastStep.act === 'probe') lastStep.screen = scr?.kind ?? '?';

    // 静止、认不出来的画面 = 启动画面那种"点一下继续"（菱形按钮在底部正中）
    // 只点 2 次：多点了就是在瞎按，宁可报错让人看一眼
    if (idle >= 2 && p.mean > 40 && splashClicks < 2) {
      const x = Math.round(cap.x + 0.5 * cap.w);
      const y = Math.round(cap.y + 0.95 * cap.h);
      if (dryRun) {
        steps.push({ at: Date.now() - t0, act: 'would-click-splash', x, y });
        return { ok: true, code: 'dry-run', steps, cap: cap.png };
      }
      const f = await focusWindow(title);
      if (f.ok) {
        splashClicks++;
        await click(x, y);
        await sleep(1800);
        let after = null;
        try { after = await shot(title); } catch {}
        const d = after ? await diff(cap.png, after.png) : 0;
        steps.push({ at: Date.now() - t0, act: 'click-splash', x, y, diff: d, ok: d > 0.01, n: splashClicks });
        if (d > 0.01) {
          idle = 0;
          try { fs.unlinkSync(after.png); } catch {}
          continue;
        }
      }
    }
    if (splashClicks >= 2 && idle >= 4) {
      return {
        ok: false,
        code: 'unrecognized',
        error: `点了 ${splashClicks} 次也没推进（当前画面：${scr?.kind ?? '看不懂'}）`,
        hint: `我看不懂这个画面，别再让我瞎点了。截图：${lastPng}`,
        steps,
        cap: lastPng,
      };
    }
    // 卡在公告/弹窗：只认这几个字，其余不动
    if (idle >= 4) {
      try {
        const r = await readScreen({ window: title, maxLines: 25 });
        const hit = matchWord(r.lines, DIALOG_WORDS);
        if (hit && !dryRun) {
          const f = await focusWindow(title);
          if (f.ok) {
            await click(hit.line.x, hit.line.y);
            steps.push({ at: Date.now() - t0, act: 'click-dialog', word: hit.word, x: hit.line.x, y: hit.line.y, ok: true });
            idle = 0;
            await sleep(1800);
            continue;
          }
        }
      } catch {}
    }
    if (idle >= 8) {
      return {
        ok: false,
        code: 'unknown-screen',
        error: '看不懂当前是哪个界面',
        hint: '把截图发我看：' + lastPng,
        steps,
        cap: lastPng,
      };
    }
    await sleep(1200);
  }

  return {
    ok: false,
    code: 'timeout',
    error: `超过 ${Math.round(timeoutMs / 1000)} 秒还没推进到主界面`,
    hint: '可能卡在加载/公告：看一眼窗口，或把截图发我',
    steps,
    cap: lastPng,
  };
}

/** 给上层用：把 steps 压成一行人类能读的进展。 */
export function describeSteps(steps) {
  return steps
    .map((s) => {
      if (s.act === 'probe') return `${s.kind}${s.button ? '+按钮' : ''}`;
      if (s.act === 'click') return `点(${s.x},${s.y})${s.ok ? '✓' : '✗'}`;
      if (s.act === 'click-dialog') return `点弹窗「${s.word}」`;
      if (s.act === 'launch') return '拉起游戏';
      if (s.act === 'would-click') return `会点(${s.x},${s.y})`;
      return s.act;
    })
    .join(' → ');
}
