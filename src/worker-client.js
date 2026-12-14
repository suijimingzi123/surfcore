// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * worker-client.js —— 常驻 Python worker 的客户端（2026-11-19 从 drag-place.js 拆出来）。
 *
 * 为什么拆：现在不止部署要用它——抓图（ImageGrab，抓屏幕所以不吃 PrintWindow 的模糊）、
 * RapidOCR、暂停判定都走同一个进程。多个模块各开一个 worker 会浪费内存和模型加载时间。
 *
 * 协议：stdin/stdout 各一行 JSON；启动时先吐一行 {"ok":true,"ready":true}。
 */

export const WORKER =
  path.join(REPO_ROOT, "scripts/deploy-worker.py");
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let _worker = null;
let _buf = '';
let _waiters = [];
let _ready = false;

function ensureWorker() {
  if (_worker && !_worker.killed) return _worker;
  _buf = '';
  _waiters = [];
  _ready = false;
  _worker = spawn(PY, [WORKER], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONPATH: 'D:\\llama\\pycv', PYTHONIOENCODING: 'utf-8' },
  });
  _worker.stdout.on('data', (d) => {
    _buf += d.toString();
    let i;
    while ((i = _buf.indexOf('\n')) >= 0) {
      const line = _buf.slice(0, i).trim();
      _buf = _buf.slice(i + 1);
      if (!line) continue;
      let j;
      try { j = JSON.parse(line); } catch { continue; }
      if (!_ready) { _ready = true; continue; }   // 启动那行 ready
      const w = _waiters.shift();
      if (w) w(j);
    }
  });
  _worker.stderr.on('data', () => {});
  _worker.on('exit', () => {
    _worker = null;
    _ready = false;
    _waiters.splice(0).forEach((w) => w(null));
  });
  _worker.on('error', () => { _worker = null; _ready = false; });
  return _worker;
}

/** 发一条命令给 worker；拿不到结果返回 null（调用方自己兜底）。 */
export function workerSend(req, timeout = 6000) {
  return new Promise(async (resolve) => {
    const w = ensureWorker();
    for (let i = 0; i < 100 && !_ready; i++) await sleep(20);   // 最多等 2s 启动
    if (!_ready) return resolve(null);
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => finish(null), timeout);
    _waiters.push(finish);
    try { w.stdin.write(JSON.stringify(req) + '\n'); } catch { finish(null); }
  });
}

/** 预热 worker（省掉第一次调用的 ~330ms 冷启动；顺带把 OCR 留到第一次真用时再加载）。 */
export function warmWorker(delayMs = 3000) {
  setTimeout(() => {
    try { ensureWorker(); } catch {}
  }, delayMs).unref?.();
}

/**
 * 用 worker 抓一张游戏窗口（**抓的是屏幕区域**，不是 PrintWindow）——
 * 2026-11-19 实测：游戏失焦时 PrintWindow 抓到的是游戏自己的"模糊版"（清晰度 10.4），
 * 而屏幕合成是清晰的（3173.5）。所以工具抓图一律走这里。
 * @returns {Promise<null|{path:string, window:{x,y,w,h}}>}
 */
export async function workerGrab(outPath) {
  const p = outPath || `D:/1/worker-grab-${Date.now()}.png`;
  const r = await workerSend({ cmd: 'grab', path: p }, 15000);
  if (!r || !r.ok) return null;
  return { path: r.path, window: r.window };
}
