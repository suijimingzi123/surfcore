// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import fs from 'node:fs';
import path from 'node:path';
import { gameTiles } from './game-tiles.js';

function resolveMemoryDir() {
  const env = process.env.SURFCORE_MEMORY_DIR;
  if (env) return env;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [path.join(home, '大肥鱼记忆'), 'D:\\大肥鱼记忆'];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const MEMORY_DIR = resolveMemoryDir();

const DIR = path.join(MEMORY_DIR, '游戏', '明日方舟');
const FILE = path.join(DIR, '地形.json');
const LEGACY = path.join(DIR, '地形-最近.json');

function load() {
  for (const f of [FILE, LEGACY]) {
    try {
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {}
  }
  return { at: null, window: null, ground: [], high: [], other: [] };
}

function key(t) { return `${t.x},${t.y}`; }

/**
 * 把「当前选中干员亮出来的格子」存成某一类地形。
 * @param {'ground'|'high'} kind
 */
export async function saveTerrain(kind) {
  if (!['ground', 'high'].includes(kind)) throw new Error('kind 只能是 ground 或 high');
  const r = await gameTiles({});
  if (!r.count) throw new Error('没亮格子：先在游戏里选中一张干员卡（近战=地面，远程=高台）');

  const data = load();
  data.window = r.window;
  data.at = new Date().toISOString();
  const otherKind = kind === 'ground' ? 'high' : 'ground';
  const otherSet = new Set((data[otherKind] ?? []).map(key));
  // 同类覆盖，另一类保留（并去掉与本类冲突的坐标）
  const mine = r.tiles.map((t) => ({ x: t.x, y: t.y }));
  const mineSet = new Set(mine.map(key));
  data[kind] = mine;
  data[otherKind] = (data[otherKind] ?? []).filter((t) => !mineSet.has(key(t)));

  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, `${JSON.stringify(data, null, 1)}\n`, 'utf8');
  return {
    ok: true,
    kind,
    saved: mine.length,
    ground: (data.ground ?? []).length,
    high: (data.high ?? []).length,
    conflict: (data[otherKind] ?? []).length,
    file: FILE,
  };
}

export function terrainSummary() {
  const d = load();
  return {
    at: d.at,
    window: d.window,
    ground: (d.ground ?? []).length,
    high: (d.high ?? []).length,
  };
}
