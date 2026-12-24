// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * memory-provider.js —— 记忆系统的"通用接口"（2026-12-13）
 *
 * 为什么要有它（主人原话）：
 *   "关于桥接方面的问题，记得从这里开始做通用接口，不然后面会很麻烦。
 *    正在运行的部分先不动，但是可以造好跑一下确为无误、且后续的链接没问题就可以换了。"
 *
 * 现状问题：bridge 曾直接依赖 `src/memory-card.js` 和向量记忆两组具体实现
 * （向量记忆已于 2026-12-13 删除，叙事适配器是唯一实现），
 * 于是"删掉向量记忆"变成拆桥接的手术。有了这层接口，桥接只认 provider，
 * 换实现 = 换注册表里的一行，不用动桥接。
 *
 * 设计约束：
 *   · **不改现有运行路径**：本模块只提供接口与适配器，谁用谁换（渐进迁移）
 *   · 每个 provider 只需实现 4 个方法：id / mode / promptBlock / recall
 *   · 失败必须可见：取不到就抛错并带上 provider id，不静默返回空
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** provider 必须实现的形状（文档用；JS 不做运行时校验的那部分交给 assertProvider）。 */
export const PROVIDER_SHAPE = Object.freeze({
  id: 'string',            // 唯一标识，例如 'narrative'
  mode: 'string',          // 写进提示词的"记忆方式"标签，例如 'narrative'
  promptBlock: '(key) => string',
  recall: '(query, opts) => Array | Promise<Array>',   // 同步/异步都允许
});

/** 校验一个 provider 是否合规；不合规抛错（失败可见）。 */
export function assertProvider(p) {
  if (!p || typeof p !== 'object') throw new Error('provider 必须是对象');
  if (!p.id || typeof p.id !== 'string') throw new Error('provider.id 必须是非空字符串');
  if (!p.mode || typeof p.mode !== 'string') throw new Error(`provider(${p.id}).mode 必须是非空字符串`);
  if (typeof p.promptBlock !== 'function') throw new Error(`provider(${p.id}).promptBlock 必须是函数`);
  if (typeof p.recall !== 'function') throw new Error(`provider(${p.id}).recall 必须是函数`);
  return p;
}

const registry = new Map();

/** 注册一个 provider（重复注册同 id 会抛错，避免静默覆盖）。 */
export function registerProvider(provider) {
  const p = assertProvider(provider);
  if (registry.has(p.id)) throw new Error(`provider 已存在：${p.id}`);
  registry.set(p.id, p);
  return p;
}

/** 取 provider；不存在就抛错（不静默回退，否则会"看起来没记忆"）。 */
export function getProvider(id) {
  const p = registry.get(String(id ?? ''));
  if (!p) {
    const known = [...registry.keys()].join(', ') || '（空）';
    throw new Error(`未知的记忆 provider：${id || '(空)'}；已注册：${known}`);
  }
  return p;
}

/** 列出已注册的 provider 元信息（给控制台/自检用）。 */
export function listProviders() {
  return [...registry.values()].map((p) => ({ id: p.id, mode: p.mode }));
}

/**
 * 叙事记忆 provider 适配器：把现有 `memory-card.js` 包成接口形状。
 * **不改变现有行为**，只是让桥接以后可以只认接口。
 */
export function createNarrativeProvider(deps) {
  const {
    memoryCardPromptBlock,   // (key) => string
    recallFullMemory,        // (paths, query, opts) => Array
    memoryCardPaths,         // () => { dir, full... }
  } = deps ?? {};
  if (typeof memoryCardPromptBlock !== 'function') throw new Error('createNarrativeProvider 需要 memoryCardPromptBlock');
  return assertProvider({
    id: 'narrative',
    mode: 'narrative',
    promptBlock(key) {
      try {
        return String(memoryCardPromptBlock(key) ?? '');
      } catch (error) {
        throw new Error(`narrative.promptBlock 失败（key=${key}）：${error?.message ?? error}`);
      }
    },
    async recall(query, opts = {}) {
      if (typeof recallFullMemory !== 'function') return [];
      const paths = typeof memoryCardPaths === 'function' ? memoryCardPaths() : null;
      if (!paths) return [];
      try {
        return await recallFullMemory(paths, String(query ?? ''), opts);
      } catch (error) {
        throw new Error(`narrative.recall 失败：${error?.message ?? error}`);
      }
    },
  });
}

/** 默认目录（与记忆卡一致），供 provider 自己读文件时用。 */
export function defaultMemoryDir({ env = process.env, home = os.homedir() } = {}) {
  if (env.SURFCORE_MEMORY_DIR) return path.resolve(env.SURFCORE_MEMORY_DIR);
  if (env.MEMORY_DIR) return path.resolve(env.MEMORY_DIR);
  const base = env.DSH_HOME ? path.resolve(env.DSH_HOME) : path.join(home, '.dsh');
  const chars = path.join(base, 'surfcore', 'characters');
  try {
    const dirs = fs.readdirSync(chars, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('char-'))
      .map((d) => path.join(chars, d.name));
    const want = env.SURFCORE_CHARACTER || env.SURFCORE_CHARACTER_ID;
    if (want) return path.join(chars, String(want), 'memory');
    const withCard = dirs.filter((d) => fs.existsSync(path.join(d, 'memory', 'memory-card.json')));
    if (withCard.length === 1) return path.join(withCard[0], 'memory');
  } catch {}
  return path.join(chars, 'default', 'memory');
}

/** 便捷：目录里有没有记忆卡（防止在错误目录上"看起来没记忆"）。 */
export function hasMemoryCard(dir = defaultMemoryDir()) {
  try { return fs.existsSync(path.join(dir, 'memory-card.json')); } catch { return false; }
}

/**
 * 文件 provider：桥接当前实际在用的那套读法，包成接口形状。
 *
 * **安全规则必须保留**（2026-11-xx 踩过的坑）：
 *   有按会话 map 时 → 只返回本会话那块；
 *   有 map 但本会话不在里面 → 返回空串；
 *   没有 map 时 → 只有 `requirePerSession` 为 false 才回退全局块。
 *   否则会把别的群/别人的私聊记忆串进来。
 */
export function createFileBlockProvider(options = {}) {
  const {
    groupsPath = '',
    promptQqPath = '',
    requirePerSession = false,
    readFile = (p) => fs.readFileSync(p, 'utf8'),
    statFile = (p) => fs.statSync(p),
  } = options;
  return assertProvider({
    id: options.id || 'files',
    mode: 'narrative',
    promptBlock(key) {
      const target = String(key ?? '').trim();
      if (target && groupsPath) {
        let mapFound = false;
        try {
          statFile(groupsPath);
          mapFound = true;
        } catch {}
        if (mapFound) {
          try {
            const parsed = JSON.parse(readFile(groupsPath));
            const blocks = parsed?.blocks ?? {};
            const text = blocks[target];
            return typeof text === 'string' ? text.trim() : '';
          } catch (error) {
            throw new Error(`files.promptBlock 读按会话 map 失败（${groupsPath}）：${error?.message ?? error}`);
          }
        }
        // requirePerSession 允许传函数：桥接的 currentMode 在模块初始化后才确定，
        // 构造时就读会踩 TDZ（ReferenceError: currentMode is not defined）。
        const perSession = typeof requirePerSession === 'function' ? requirePerSession() : requirePerSession;
        if (perSession) return '';
      }
      if (!promptQqPath) return '';
      try {
        return readFile(promptQqPath).trim();
      } catch (error) {
        throw new Error(`files.promptBlock 读全局块失败（${promptQqPath}）：${error?.message ?? error}`);
      }
    },
    async recall() {
      return [];
    },
  });
}

/**
 * 只做检索的 provider（2026-12-13）。
 *
 * 为什么单独一个：桥接只用 promptBlock（读文件），而检索是插件工具那条路。
 * 两边共用同一个接口形状，将来换实现（比如换成本地索引）只改 provider。
 *
 * promptBlock 返回空串是**故意的**：检索 provider 不参与注入，
 * 空串不会被当成"记忆为空"——注入仍然走 createFileBlockProvider。
 */
export function createRecallProvider(deps = {}) {
  const { recallFullMemory, paths, id = 'narrative-recall' } = deps;
  if (typeof recallFullMemory !== 'function') throw new Error('createRecallProvider 需要 recallFullMemory');
  return assertProvider({
    id,
    mode: 'narrative',
    promptBlock() {
      return '';
    },
    recall(query, opts = {}) {
      // 注意：**允许同步返回**（recallFullMemory 本身是同步的）。
      // 调用方如果是同步函数（例如 fullMemoryCardSnapshot），不能强制 await。
      try {
        const p = typeof paths === 'function' ? paths() : paths;
        return recallFullMemory(p, String(query ?? ''), opts);
      } catch (error) {
        throw new Error(`${id}.recall 失败：${error?.message ?? error}`);
      }
    },
  });
}
