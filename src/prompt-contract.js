// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
/**
 * prompt-contract.js —— 注入产物的契约校验（2026-12-12）
 *
 * 为什么有这个文件：
 *   2026-12-12 踩过一次：只验证 `memory-card-prompt-qq.md` 写对了（226 字），
 *   但桥接实际是**按会话 key 读 `memory-card-prompt-qq-groups.json` 的 blocks[key]`**，
 *   私聊块还是 3068 字的老格式 —— 等于换框架换了个寂寞。
 *
 *   **教训：验注入不能看文件，要看桥接真正返回的东西。**
 *   这里把"桥接会读到什么"的规则写成断言，
 *   写完产物就跑一次，不合格就报警（可见，不静默）。
 *
 * 纯函数：只读，不写、不改状态。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 分层注入必须带的标记（用来区分新旧格式）。 */
export const LAYERED_MARK = '索引 + 命中';

/**
 * 校验注入产物。
 * @param {{dir:string, maxChars?:number, requireLayered?:boolean}} options
 * @returns {{ok:boolean, issues:string[], stats:object}}
 */
export function verifyPromptArtifacts(options = {}) {
  const dir = options.dir;
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 400;
  const requireLayered = options.requireLayered !== false;
  const issues = [];
  const stats = { promptChars: 0, blockCount: 0, blockMaxChars: 0, blocksMissing: [] };

  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, issues: [`记忆目录不存在：${dir}`], stats };
  }

  // ① 全局块
  const promptFile = path.join(dir, 'memory-card-prompt-qq.md');
  if (!fs.existsSync(promptFile)) {
    issues.push('缺少 memory-card-prompt-qq.md');
  } else {
    const text = fs.readFileSync(promptFile, 'utf8').trim();
    stats.promptChars = text.length;
    if (!text) issues.push('memory-card-prompt-qq.md 是空的（等于她没记忆）');
    if (requireLayered && text && !text.includes(LAYERED_MARK)) {
      issues.push('memory-card-prompt-qq.md 不是分层格式');
    }
  }

  // ② 会话块：**桥接真正读的是这个**（只要文件存在就按 key 取，不回退全局块）
  const groupsFile = path.join(dir, 'memory-card-prompt-qq-groups.json');
  if (fs.existsSync(groupsFile)) {
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(groupsFile, 'utf8')); } catch (e) {
      issues.push(`会话块文件不是合法 JSON：${e.message}`);
    }
    const blocks = parsed?.blocks;
    if (!blocks || typeof blocks !== 'object') {
      issues.push('会话块文件里没有 blocks 对象');
    } else {
      const keys = Object.keys(blocks);
      stats.blockCount = keys.length;
      if (!keys.length) issues.push('会话块是空的（桥接会返回空记忆）');
      for (const key of keys) {
        const text = typeof blocks[key] === 'string' ? blocks[key].trim() : '';
        stats.blockMaxChars = Math.max(stats.blockMaxChars, text.length);
        if (!text) { stats.blocksMissing.push(key); issues.push(`会话块 ${key} 是空的`); continue; }
        if (text.length > maxChars + 50) {
          issues.push(`会话块 ${key} 太长：${text.length} 字（上限 ${maxChars}）`);
        }
        if (requireLayered && !text.includes(LAYERED_MARK)) {
          issues.push(`会话块 ${key} 不是分层格式（还是老的长块）`);
        }
      }
    }
  } else {
    // 文件不存在时桥接会回退全局块 —— 这是允许的，但统计里标出来
    stats.blockCount = -1;
  }

  return { ok: issues.length === 0, issues, stats };
}
