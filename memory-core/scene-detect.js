// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * scene-detect.js —— 判断"她现在在干什么"，供分层注入选场景（P3，2026-12-12）
 *
 * 依据：只看**最近的工具调用**，不猜、不看聊天内容。
 *   · 最近 N 分钟里有 game_* / click_* / launch_app / close_app / screen_* → game
 *   · 否则 → chat
 *
 * 为什么不用"她说了什么"来判断：那要读聊天内容，既慢又容易误判；
 * 工具调用是**行为事实**，和"在玩游戏"是同一件事。
 *
 * 纯函数，不写文件、不改状态，方便测试。
 */
import fs from 'node:fs';

/** 判定游戏侧动作的正则（和 seed-skill-index 的能力域保持一致）。 */
const GAME_TOOL_RE = /^(game_|click_|launch_app$|close_app$|screen_)/;

export const SCENE_DEFAULTS = Object.freeze({
  windowMs: 30 * 60 * 1000,   // 30 分钟内有游戏动作 → 算在玩
  maxLines: 4000,             // 只看文件末尾这么多行，避免大文件拖慢
});

/**
 * @param {{callsFile?:string, now?:number, windowMs?:number, maxLines?:number}} options
 * @returns {{scene:'game'|'chat', lastGameAt:number|null, gameCalls:number, sampled:number, reason:string}}
 */
export function detectScene(options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const windowMs = Number.isFinite(Number(options.windowMs)) ? Number(options.windowMs) : SCENE_DEFAULTS.windowMs;
  const maxLines = Number.isFinite(Number(options.maxLines)) ? Number(options.maxLines) : SCENE_DEFAULTS.maxLines;
  const file = options.callsFile;

  if (!file) return { scene: 'chat', lastGameAt: null, gameCalls: 0, sampled: 0, reason: '没给调用日志路径' };
  if (!fs.existsSync(file)) return { scene: 'chat', lastGameAt: null, gameCalls: 0, sampled: 0, reason: '调用日志不存在' };

  let lines;
  try {
    const raw = fs.readFileSync(file, 'utf8').split('\n');
    lines = raw.length > maxLines ? raw.slice(-maxLines) : raw;
  } catch {
    return { scene: 'chat', lastGameAt: null, gameCalls: 0, sampled: 0, reason: '读不到调用日志' };
  }

  const since = now - windowMs;
  let lastGameAt = null;
  let gameCalls = 0;
  let sampled = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    // JSON 里的 "null" 会解析成 null；还有可能是数组/数字 → 必须先判对象，否则 o.type 抛异常
    if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
    if (o.type !== 'call' || !o.tool) continue;
    sampled += 1;
    const t = Date.parse(o.time ?? '');
    if (!Number.isFinite(t) || t < since) continue;
    const name = String(o.tool).replace(/^mcp__[a-z-]+__/, '');
    if (!GAME_TOOL_RE.test(name)) continue;
    gameCalls += 1;
    if (lastGameAt === null || t > lastGameAt) lastGameAt = t;
  }

  if (gameCalls > 0) {
    const mins = Math.round((now - lastGameAt) / 60000);
    return {
      scene: 'game', lastGameAt, gameCalls, sampled,
      reason: `最近 ${mins} 分钟内有 ${gameCalls} 次游戏动作`,
    };
  }
  return {
    scene: 'chat', lastGameAt, gameCalls: 0, sampled,
    reason: `近 ${Math.round(windowMs / 60000)} 分钟没有游戏动作`,
  };
}
