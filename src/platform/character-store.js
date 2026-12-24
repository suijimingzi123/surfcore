// SPDX-License-Identifier: MIT
// character-store.js —— 角色/记忆目录定位（平台层，2026-12-21）
// 目标：不再写死 char-mvtlbkwp / 用户名；支持多角色时显式选择（config.characterId / SURFCORE_CHARACTER）。
import fs from 'node:fs';
import path from 'node:path';
import { surfcoreHome } from './paths.js';

/** 所有角色目录（<surfcoreHome>/characters/char-*）。 */
export function findCharacterDirs({ config = {}, env = process.env, osHome, platform, fsImpl = fs } = {}) {
  const root = path.join(surfcoreHome({ config, env, osHome, platform }), 'characters');
  let entries = [];
  try { entries = fsImpl.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((d) => d.isDirectory() && d.name.startsWith('char-'))
    .map((d) => path.join(root, d.name))
    .sort();
}

/**
 * 当前角色的 memory 目录。
 * 优先级：config.characterDir > 环境 SURFCORE_CHARACTER / config.characterId（匹配 char-*）> 唯一角色。
 * 找不到或无法唯一确定 → 抛错并给可操作的提示（不猜错角色）。
 */
export function resolveCharacterMemoryDir({ config = {}, env = process.env, osHome, platform, fsImpl = fs, character } = {}) {
  if (config.characterDir) return path.join(path.resolve(String(config.characterDir)), 'memory');
  const dirs = findCharacterDirs({ config, env, osHome, platform, fsImpl });
  // 有 memory-card.json 的才算“真实记忆角色”；只剩没内容的占位目录时不猜错
  const withMemory = dirs.filter((d) => { try { return fsImpl.existsSync(path.join(d, 'memory', 'memory-card.json')); } catch { return false; } });
  const pool = withMemory.length ? withMemory : dirs;
  const wanted = character || env.SURFCORE_CHARACTER || config.characterId;
  if (wanted) {
    const hit = pool.find((d) => path.basename(d) === String(wanted));
    if (!hit) throw new Error(`找不到角色 ${wanted}（已有：${pool.map((d) => path.basename(d)).join(', ') || '无'}）`);
    return path.join(hit, 'memory');
  }
  if (pool.length === 1) return path.join(pool[0], 'memory');
  if (pool.length === 0) throw new Error('没有找到角色目录（characters/char-*）；可用 config.characterDir 或 SURFCORE_CHARACTER 指定');
  throw new Error(`发现多个角色（${pool.map((d) => path.basename(d)).join(', ')}）；请设置 config.characterId 或环境变量 SURFCORE_CHARACTER`);
}

/** 角色记忆目录下的常用文件。 */
export function characterMemoryFiles({ config = {}, env = process.env, osHome, platform, fsImpl = fs, character } = {}) {
  const dir = resolveCharacterMemoryDir({ config, env, osHome, platform, fsImpl, character });
  return {
    dir,
    card: path.join(dir, 'memory-card.json'),
    inbox: path.join(dir, 'memory-inbox.jsonl'),
    promptQq: path.join(dir, 'memory-card-prompt-qq.md'),
    promptQqGroups: path.join(dir, 'memory-card-prompt-qq-groups.json'),
  };
}
