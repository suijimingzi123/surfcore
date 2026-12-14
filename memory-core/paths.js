// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * paths.js —— 存储路径的唯一来源（2026-12-13 补规划）
 *
 * 背景：之前一直"模拟大脑"，路径是散着写的（书库在 D:\大肥鱼记忆，
 * 记忆卡在 ~/.dsh/...），没有统一规划。这里收口：
 *
 *   记忆根（书库）：  默认 D:\大肥鱼记忆（旧机器）或 ~/大肥鱼记忆（新机器）
 *   记忆卡：          ~/.dsh/surfcore/characters/<char>/memory/memory-card.json（由 DSH 管理）
 *   运行时状态：      <仓库>/state（日志、清单、临时文件，gitignore）
 *
 * 兼容原则：**绝不迁移、绝不改旧数据**。只做"解析到正确位置"：
 *   1) 环境变量 SURFCORE_MEMORY_DIR 优先（用户显式指定）
 *   2) 已存在的常见位置（用户目录下的，优先）
 *   3) 用户目录下的默认路径（不存在也没关系，调用方会 mkdir）
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const MEMORY_DIR_NAME = '大肥鱼记忆';

/** 候选目录（按优先级） */
export function memoryRootCandidates() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const out = [];
  if (process.env.SURFCORE_MEMORY_DIR) out.push(process.env.SURFCORE_MEMORY_DIR);
  out.push(path.join(home, MEMORY_DIR_NAME));
  out.push(`D:\\${MEMORY_DIR_NAME}`);
  return out;
}

/** 记忆根（书库）——永远是绝对路径 */
export function resolveMemoryRoot() {
  const env = process.env.SURFCORE_MEMORY_DIR;
  if (env) return path.resolve(env);
  const [homePath, legacy] = memoryRootCandidates();
  for (const c of [homePath, legacy]) {
    try { if (c && fs.existsSync(c)) return path.resolve(c); } catch {}
  }
  return path.resolve(homePath ?? path.join(os.homedir(), MEMORY_DIR_NAME));
}

/** 书库里的子目录（b站 / QQ / 书架 / 游戏 / 读书 / 黑话 …） */
export function memorySubdir(...parts) {
  return path.join(resolveMemoryRoot(), ...parts);
}

/** DSH 角色数据目录（记忆卡所在） */
export function characterDataDir(characterId) {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  return path.join(home, '.dsh', 'surfcore', 'characters', characterId);
}

/** 仓库状态目录 */
export function stateDir(repoRoot) {
  return path.join(repoRoot, 'state');
}

/** 一份可打印的解析结果（排障用） */
export function describePaths() {
  return {
    memoryRoot: resolveMemoryRoot(),
    candidates: memoryRootCandidates(),
    env: process.env.SURFCORE_MEMORY_DIR || null,
  };
}
