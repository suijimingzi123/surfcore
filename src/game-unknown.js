// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import fs from 'node:fs';
import path from 'node:path';

/**
 * game-unknown.js —— 看见没见过的东西时，自动存档（2026-11-18）。
 *
 * 主人指出的缺口：「工具只有检索和识别，没有看见新东西去记录保存的」。
 * 之前只有 `game_teach_screen`（人先给名字才存），等于全靠人；没人命名，见过 100 次也还是"看不懂"。
 *
 * 现在：
 *   1. 认不出 → 把这一帧（截图 + 屏幕文字）存进 `state/game-unknown/`，给个编号；
 *   2. 下次同一画面 → 靠文字比对命中编号，直接说"又是 #3"，**不再重复 OCR 两遍**；
 *   3. 事后给个名字（`promote`）→ 升级成正式界面表，进 `assets/game/layouts/`。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const DIR = path.join(REPO, 'state', 'game-unknown');
const INDEX = path.join(DIR, 'index.json');

function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return { nextId: 1, items: [] };
  }
}

function writeIndex(idx) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(idx, null, 1), 'utf8');
}

const norm = (t) => String(t ?? '').replace(/\s+/g, '');

/** 两串文字的重合度（0~1）。 */
function overlap(a, b) {
  const A = a.filter((t) => t.length >= 2);
  const B = b.filter((t) => t.length >= 2);
  if (!A.length || !B.length) return { score: 0, hit: 0 };
  const hit = A.filter((x) => B.some((y) => y.includes(x) || x.includes(y))).length;
  return { score: hit / Math.max(A.length, B.length), hit };
}

/** 找找这个画面以前是不是见过。 */
export function matchUnknown(texts) {
  const idx = readIndex();
  let best = null;
  const now = texts.map(norm);
  for (const it of idx.items) {
    const { score, hit } = overlap(now, (it.texts ?? []).map(norm));
    if (hit >= 2 && score >= 0.5 && (!best || score > best.score)) best = { ...it, score, hit };
  }
  return best;
}

/** 记下一个没见过的东西（同一画面已存在就不再新增，只 +1 次数）。 */
export function rememberUnknown({ png, texts, size }) {
  const idx = readIndex();
  const now = texts.map(norm);
  const seen = idx.items.find((it) => {
    const { score, hit } = overlap(now, (it.texts ?? []).map(norm));
    return hit >= 2 && score >= 0.5;
  });
  if (seen) {
    seen.hits = (seen.hits ?? 1) + 1;
    seen.lastAt = new Date().toISOString();
    writeIndex(idx);
    return { ...seen, repeated: true };
  }

  const id = idx.nextId++;
  let shot = null;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    shot = `unknown-${String(id).padStart(3, '0')}.png`;
    fs.copyFileSync(png, path.join(DIR, shot));
  } catch {}
  const item = {
    id,
    at: new Date().toISOString(),
    size: size ?? null,
    texts: texts.slice(0, 40),
    shot,
    hits: 1,
  };
  idx.items.push(item);
  writeIndex(idx);
  return { ...item, repeated: false };
}

/** 列出所有"见过但还没命名"的界面。 */
export function listUnknown() {
  const idx = readIndex();
  return idx.items.map((it) => ({
    id: it.id,
    hits: it.hits ?? 1,
    at: it.at,
    texts: (it.texts ?? []).slice(0, 6),
    shot: it.shot,
    named: Boolean(it.promotedTo),
  }));
}

/** 给某个编号起名字：升级成正式界面表（之后 game_screen 就认得）。 */
export function promoteUnknown(id, name, { note = '' } = {}) {
  const idx = readIndex();
  const it = idx.items.find((x) => x.id === Number(id));
  if (!it) throw new Error(`没有 #${id} 这个未命名界面`);
  const safe = String(name).replace(/[\\/:*?"<>|]/g, '_');
  const file = path.join(REPO, 'assets', 'game', 'layouts', `${safe}.json`);
  let data = { note: `由未命名界面 #${id} 提升（${new Date().toISOString()}）`, buttons: {} };
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {}
  data.ref = it.size ?? data.ref ?? null;
  data.screen = { name: safe, size: it.size, texts: it.texts ?? [], at: new Date().toISOString(), note };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 1), 'utf8');
  it.promotedTo = safe;
  it.promotedAt = new Date().toISOString();
  writeIndex(idx);
  return { ok: true, id: Number(id), name: safe, file, texts: (it.texts ?? []).length };
}
