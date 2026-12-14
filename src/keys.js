// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';

/**
 * keys.js —— 真键盘注入（SendInput + 扫描码），给游戏用。
 *
 * 为什么不用 SendKeys：它发的是窗口消息，游戏读原始输入，根本不看 → 等于没按。
 * 实测（2026-11-18）：记事本里能打出 "abc"，说明这条链路是真的。
 */

const KEYS = 'D:\\llama\\tools\\keys.exe';

/** 常用键 → 虚拟键码（VK）。SendKeys 写法和常见别名都收。 */
const VK = {
  A: 0x41, B: 0x42, C: 0x43, D: 0x44, E: 0x45, F: 0x46, G: 0x47, H: 0x48, I: 0x49,
  J: 0x4a, K: 0x4b, L: 0x4c, M: 0x4d, N: 0x4e, O: 0x4f, P: 0x50, Q: 0x51, R: 0x52,
  S: 0x53, T: 0x54, U: 0x55, V: 0x56, W: 0x57, X: 0x58, Y: 0x59, Z: 0x5a,
  0: 0x30, 1: 0x31, 2: 0x32, 3: 0x33, 4: 0x34, 5: 0x35, 6: 0x36, 7: 0x37, 8: 0x38, 9: 0x39,
  ENTER: 0x0d, RETURN: 0x0d, ESC: 0x1b, ESCAPE: 0x1b, TAB: 0x09, SPACE: 0x20, BACKSPACE: 0x08,
  UP: 0x26, DOWN: 0x28, LEFT: 0x25, RIGHT: 0x27,
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75,
  F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7a, F12: 0x7b,
  CTRL: 0x11, CONTROL: 0x11, SHIFT: 0x10, ALT: 0x12,
};

/** 把 "a" / "{ENTER}" / "F2" 解析成 VK；解析不了返回 null。 */
export function resolveKey(raw) {
  const s = String(raw ?? '').trim();
  const t = s.replace(/^\{|\}$/g, '').toUpperCase();
  return VK[t] ?? null;
}

function run(args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const p = spawn(KEYS, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    const t = setTimeout(() => { try { p.kill(); } catch {} reject(new Error('keys.exe 超时')); }, timeout);
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0 && out.includes('OK')) resolve({ ok: true, detail: out.trim() });
      else reject(new Error(`按键失败：${(out + err).trim() || `exit ${code}`}`));
    });
  });
}

/** 按一下（可指定按住时长，默认 60ms；游戏里短按容易漏，建议 80+）。 */
export async function pressKey(name, holdMs = 80) {
  const vk = resolveKey(name);
  if (vk == null) throw new Error(`不认识这个键：${name}（支持 A-Z / 0-9 / ENTER / ESC / TAB / SPACE / 方向键 / F1-F12）`);
  return run(['press', String(vk), String(holdMs)]);
}

/** 按下一串（只支持 ASCII 字母数字和空格；中文得走别的方式）。 */
export async function typeText(text, holdMs = 50) {
  const out = [];
  for (const ch of String(text ?? '')) {
    if (ch === ' ') out.push(await pressKey('SPACE', holdMs));
    else if (/[A-Za-z0-9]/.test(ch)) out.push(await pressKey(ch.toUpperCase(), holdMs));
    else throw new Error(`typeText 只支持字母数字空格，遇到：${ch}`);
  }
  return { ok: true, detail: `打了 ${out.length} 个字符` };
}
