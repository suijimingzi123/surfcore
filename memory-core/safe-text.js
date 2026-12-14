// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * safe-text.js（包内副本）—— 2026-12-13
 *
 * 为什么复制一份：memory-core 要做成可独立安装的包，不能 import ../src/ 里的东西。
 * 这里只保留 memory-card 真正用到的 sliceHead（截断时不劈开代理对）。
 */
const HIGH = (code) => code >= 0xd800 && code <= 0xdbff;

export function sliceHead(text, max) {
  const s = String(text ?? '');
  const n = Math.max(0, Math.floor(Number(max) || 0));
  if (s.length <= n) return s;
  let cut = n;
  if (cut > 0 && HIGH(s.charCodeAt(cut - 1))) cut -= 1;
  return s.slice(0, cut);
}
