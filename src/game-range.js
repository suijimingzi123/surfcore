// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import fs from 'node:fs';
import path from 'node:path';

/**
 * game-range.js —— 用「干员攻击范围数据」算朝向（2026-11-21）。
 *
 * 数据：`<记忆目录>\书架\方舟游戏机制\_数据\干员攻击范围.json`
 *   · operators[charId].normal[]：按精英阶段（精0/精1/精2）的**常态**范围
 *     grids = 相对干员自己那格的 (row, col) 偏移；row+ = 画面下方，col+ = 画面右方
 *   · operators[charId].skillRanges[]：**技能改变后的范围**（⚠️非常态，默认不用）
 *
 * 朝向约定（实测）：
 *   grids 是按「**朝右**」存的（夜刀 pioneer 的范围 = [[0,0],[0,1]]，即自己 + 右边一格）。
 *   四个朝向用纯旋转换算：
 *     right: (r, c)
 *     down : (c, -r)
 *     left : (-r, -c)
 *     up   : (-c, r)
 *   ⇒ **绝不朝目标直接拉**，而是"枚举朝向 → 看哪个朝向的范围包含目标格"。
 *
 * 特点：**纯计算，不点游戏、不截图**，零风险。
 */

function dataPath() {
  if (process.env.SURFCORE_GAME_RANGE_DATA) return process.env.SURFCORE_GAME_RANGE_DATA;
  const roots = [process.env.SURFCORE_MEMORY_DIR, fs.existsSync('D:\\大肥鱼记忆') ? 'D:\\大肥鱼记忆' : null, path.join(process.env.USERPROFILE || process.env.HOME || '', '大肥鱼记忆')].filter(Boolean);
  for (const root of roots) { const p = path.join(root, '书架', '方舟游戏机制', '_数据', '干员攻击范围.json'); if (fs.existsSync(p)) return p; }
  return path.join(roots[roots.length - 1] || '', '书架', '方舟游戏机制', '_数据', '干员攻击范围.json');
}
let cache = null;

export function loadRanges() {
  if (cache) return cache;
  const raw = fs.readFileSync(dataPath(), 'utf8');
  cache = JSON.parse(raw);
  return cache;
}

/** 找干员：按中文名或 charId。返回 {charId, op} 或 null。 */
export function findOperator(nameOrId) {
  const d = loadRanges();
  const ops = d.operators || {};
  if (ops[nameOrId]) return { charId: nameOrId, op: ops[nameOrId] };
  const key = String(nameOrId || '').trim();
  for (const [cid, op] of Object.entries(ops)) {
    if (op.name === key) return { charId: cid, op };
  }
  return null;
}

const ROT = {
  right: (r, c) => [r, c],
  down: (r, c) => [c, -r],
  left: (r, c) => [-r, -c],
  up: (r, c) => [-c, r],
};

/** 把某朝向下的范围展开成绝对格子集合（相对干员格为 (0,0)）。 */
export function rangeCells(grids, facing) {
  const f = ROT[facing] || ROT.right;
  return (grids || []).map((g) => {
    const [r, c] = f(Number(g.row) || 0, Number(g.col) || 0);
    return { row: r, col: c };
  });
}

/**
 * 算「哪个朝向能让范围盖住目标」。
 * @param {object} p
 * @param {string} p.operator   干员中文名或 charId
 * @param {{row:number,col:number}} p.from      干员所在格（相对坐标，自己定原点也行）
 * @param {{row:number,col:number}} p.target    目标格
 * @param {'精0'|'精1'|'精2'} [p.phase]         默认取数据里最后一个（最高精英阶段）
 * @param {boolean} [p.allowSkill]              是否也考虑技能改变的范围（默认 false）
 * @returns {object} {ok, operator, phase, results:[{facing, covers, distance}], best}
 */
export function planFacing({ operator, from, target, phase, allowSkill = false } = {}) {
  const found = findOperator(operator);
  if (!found) return { ok: false, error: `没找到干员：${operator}` };
  const { charId, op } = found;
  const normals = op.normal || [];
  if (!normals.length) return { ok: false, error: `干员 ${op.name} 没有范围数据` };

  let sel = null;
  if (phase) sel = normals.find((n) => n.phase === phase);
  if (!sel) sel = normals[normals.length - 1];      // 默认最高精英阶段

  const fr = Number(from?.row) || 0;
  const fc = Number(from?.col) || 0;
  const tr = Number(target?.row) || 0;
  const tc = Number(target?.col) || 0;

  const results = [];
  for (const facing of ['up', 'down', 'left', 'right']) {
    const cells = rangeCells(sel.grids, facing);
    const abs = cells.map((c) => ({ row: c.row + fr, col: c.col + fc }));
    const covers = abs.some((c) => c.row === tr && c.col === tc);
    const dist = Math.abs(tr - fr) + Math.abs(tc - fc);
    results.push({ facing, covers, distance: dist, cellCount: abs.length });
  }
  const best = results.find((r) => r.covers) || null;
  return {
    ok: true,
    charId,
    operator: op.name,
    profession: op.profession,
    subProfessionId: op.subProfessionId,
    rarity: op.rarity,
    phase: sel.phase,
    rangeId: sel.rangeId,
    usedNormal: true,
    skillRangesNote: (op.skillRanges || []).length
      ? `⚠️ 这个干员有 ${op.skillRanges.length} 个技能会改变攻击范围（${op.skillRanges.map((s) => s.skillName).join('/')}）；上面算的是**常态**范围，技能生效时要另算。`
      : '',
    results,
    best,
    note: best
      ? `朝向选 ${best.facing}（这个朝向的范围能盖住目标格）`
      : '4 个朝向都盖不到目标格 —— 要么站得太远，要么该换位置/换干员',
  };
}

/** 屏幕坐标 → 格子偏移（用格子像素尺寸估算，够用于朝向规划）。 */
export function screenDeltaToTiles(fromScreen, targetScreen, tileW = 90, tileH = 71) {
  const dx = Number(targetScreen?.x ?? 0) - Number(fromScreen?.x ?? 0);
  const dy = Number(targetScreen?.y ?? 0) - Number(fromScreen?.y ?? 0);
  return { row: Math.round(dy / tileH), col: Math.round(dx / tileW), dx, dy };
}
