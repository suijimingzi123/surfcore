// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import { look } from './screen-vision.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SHOT = 'D:\\llama\\tools\\screenshot.exe';
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const LIB = path.join(REPO, 'scripts', 'state-lib.py');

function run(bin, args, timeout = 90000) {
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

function parse(out) {
  const line = out.split('\n').map((l) => l.trim()).filter(Boolean).pop();
  try { return JSON.parse(line); } catch { return { raw: line }; }
}

/** 截当前游戏窗口。 */
async function capture(winTitle = '明日方舟') {
  const png = path.join(os.tmpdir(), `dsh-state-${Date.now()}.png`);
  const r = await run(SHOT, [winTitle, png, '0', '95']);
  const m = r.out.match(/OK\s+(\S+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/);
  if (!m || Number(m[4]) >= 1920) throw new Error('没找到游戏窗口（截图回退整屏了）');
  return { png, window: { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) } };
}

/** 判断当前是什么界面。 */
export async function gameState({ window: winTitle = '明日方舟' } = {}) {
  const { png, window } = await capture(winTitle);
  const r = await run(PY, [LIB, 'predict', png]);
  try { fs.unlinkSync(png); } catch {}
  const j = parse(r.out);
  // 暗屏（loading/unknown）容易和剧情混淆：用线上视觉确认一次（约 1 秒，量很小）
  let visionFallback = null;
  if (j.label === 'unknown' || j.label === 'battle' || (j.label === 'loading' && (j.dist ?? 1) > 0.5)) {
    try {
      const v = await look({ mode: 'game', question: '判断这是什么界面，只回答一个词。规则：屏幕下方有一排干员头像卡 + 右上角暂停键 = 战斗；一张大角色立绘 + 星星 + NEW = 抽卡结果；黑底 + 底部一行对话文字 = 剧情；纯黑/转圈加载 = 加载；有开始行动按钮 = 编队；主菜单图标栏 = 主界面。' });
      const txt = String(v.text || '');
      const map = { '战斗': 'battle', '剧情': 'story', '加载': 'loading', '编队': 'formation', '主界面': 'menu', '结算': 'result', '抽卡': 'result', '招募': 'result', '商店': 'shop' };
      for (const [k, val] of Object.entries(map)) {
        if (txt.includes(k)) { visionFallback = { raw: txt.trim(), mapped: val }; break; }
      }
      if (!visionFallback) visionFallback = { raw: txt.trim(), mapped: null };
    } catch (e) {
      visionFallback = { error: e?.message ?? String(e) };
    }
  }
  const finalLabel = visionFallback?.mapped ?? j.label;
  return { ok: true, window, label: finalLabel, heuristicLabel: j.label, visionFallback, ...j, label: finalLabel };
}

/** 把当前界面教给库（她自学用）。 */
export async function learnState(label, note = '', { window: winTitle = '明日方舟' } = {}) {
  const { png } = await capture(winTitle);
  const r = await run(PY, [LIB, 'learn', png, label, note]);
  try { fs.unlinkSync(png); } catch {}
  const j = parse(r.out);
  if (!j.ok) throw new Error(j.raw ?? '学习失败');
  return j;
}

/** 库里有哪些界面。 */
export async function listStates() {
  const r = await run(PY, [LIB, 'list']);
  return parse(r.out);
}
