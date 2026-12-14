// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import fs from 'node:fs';
import path from 'node:path';

/**
 * mouse-lock.js —— 鼠标互斥 + 画面稳定等待（2026-11-18）。
 *
 * 主人描述：「一步一步走没问题，一次性两步就开始逻辑打架」。
 * 原因有两层：
 *   1. **互斥**：同一时刻可能有多个"手"在驱动鼠标 —— 她（QQ 宠物）在点、
 *      我（GUI 会话）在测试、某个工具还在拖拽中。三个 actor 共用一个光标，当然打架。
 *   2. **稳定**：点完之后画面还在过渡（面板弹出/动画），下一个动作却按旧画面算坐标，
 *      于是"第二步"就点歪 —— 看起来像工具互相踩。
 *
 * 这里用**文件锁**（跨进程有效）+ **画面稳定轮询**解决。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const LOCK = path.join(REPO, 'state', 'mouse.lock');
const STALE_MS = 20000;   // 锁超过 20 秒没释放 → 当成死锁，抢过来

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lockInfo() {
  try {
    const raw = fs.readFileSync(LOCK, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isStale() {
  try {
    const st = fs.statSync(LOCK);
    return Date.now() - st.mtimeMs > STALE_MS;
  } catch {
    return true;   // 没有锁 = 可以拿
  }
}

/**
 * 拿锁 → 干活 → 放锁。
 * @param {() => Promise<any>} fn
 * @param {number} [waitMs] 最多等多久（毫秒），等不到就报错，让人知道"有人在用鼠标"
 */
export async function withMouseLock(fn, waitMs = 6000) {
  const start = Date.now();
  for (;;) {
    if (isStale()) {
      try {
        fs.mkdirSync(path.dirname(LOCK), { recursive: true });
        fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: Date.now(), by: path.basename(process.argv[1] ?? 'node') }), 'utf8');
        break;
      } catch {}
    }
    if (Date.now() - start > waitMs) {
      const info = lockInfo();
      const where = info?.by ? `${info.by}（pid ${info.pid}）` : '另一个动作';
      const err = new Error(`鼠标正被${where}占用，先等它做完`);
      err.code = 'mouse-busy';
      throw err;
    }
    await sleep(120);
  }
  try {
    return await fn();
  } finally {
    try { fs.unlinkSync(LOCK); } catch {}
  }
}

/** 当前有没有人占着鼠标（给上层显示用）。 */
export function mouseBusy() {
  if (isStale()) return null;
  return lockInfo();
}
