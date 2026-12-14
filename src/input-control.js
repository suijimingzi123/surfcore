// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { pressKey, typeText } from './keys.js';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PS1 = path.join(ROOT, 'scripts', 'input-control.ps1');

const CONFIG_PATH = path.join(path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..'), 'config.json');

/** 鼠标控制总开关（config.json → control.mouseEnabled，默认开）。 */
function mouseEnabled() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
    const v = JSON.parse(raw)?.control?.mouseEnabled;
    return v !== false;
  } catch {
    // 2026-11-17 事故：这里以前 return true（读不到配置就放行）。
    // 而 input-control.js 当时**根本没 import fs**，于是每次读都抛异常 → 永远放行 →
    // 主人把鼠标开关关掉，她照样能点（卫戍协议那次就是这么发现的）。
    // 安全开关必须 fail-closed：读不到就当"不许动"。
    return false;
  }
}

const ACTIONS = new Set(['move', 'click', 'dblclick', 'rightclick', 'down', 'up', 'drag', 'type', 'key']);

/**
 * 控制鼠标键盘（真实注入，会动你的鼠标）。
 * @param {object} o
 * @param {string} o.action move|click|dblclick|rightclick|down|up|drag|type|key
 * @param {number} [o.x] @param {number} [o.y]
 * @param {number} [o.x2] @param {number} [o.y2] drag 终点
 * @param {number} [o.duration] drag 时长 ms
 * @param {string} [o.text] type 文本
 * @param {string} [o.key] key 按键（SendKeys 语法，如 {ENTER}）
 */
export async function input({ action, x = 0, y = 0, x2 = 0, y2 = 0, duration = 300, text = '', key = '' } = {}) {
  if (!mouseEnabled()) return Promise.reject(new Error('鼠标控制已关闭（桌面「一键开启鼠标」可以打开）'));

  // 2026-11-18：键盘改走 keys.exe（SendInput + 扫描码）。
  // 以前走 SendKeys，发的是窗口消息，游戏不认（主人："按 A 没反应"）。
  if (action === 'key') return pressKey(key || 'ENTER', 80);
  if (action === 'type') return typeText(text, 50);
  if (!ACTIONS.has(action)) return Promise.reject(new Error(`不支持的动作：${action}`));
  const args = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1,
    '-Action', action, '-X', String(x), '-Y', String(y), '-X2', String(x2), '-Y2', String(y2),
    '-Duration', String(duration), '-Text', text, '-Key', key];
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', args, { windowsHide: true });
    let outText = '';
    let errText = '';
    p.stdout.on('data', (d) => { outText += d.toString(); });
    p.stderr.on('data', (d) => { errText += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      const ok = code === 0 && outText.includes('OK');
      if (ok) resolve({ ok: true, detail: outText.trim() });
      else reject(new Error(`${outText.trim() || errText.trim() || `exit ${code}`}`));
    });
  });
}
