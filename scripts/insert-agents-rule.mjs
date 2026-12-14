#!/usr/bin/env node
/**
 * 往 AGENTS.md 里插入一条"改动后必做"的规则（幂等，可重复跑）。
 *
 * 为什么要有这个脚本：
 *   · 规则必须落在 AGENTS.md（每个会话自动注入），不能做成定时任务 ——
 *     定时任务的上下文跟着会话走，会话满了会滚动归档，任务就丢了（2026-11-09 主人指出）。
 *   · 手工往多个 AGENTS.md 里粘同一段话容易漂移；这里用标记 + 幂等插入，跑几次结果一样。
 *
 * 用法：
 *   node scripts/insert-agents-rule.mjs                  # 默认插工作区 + 本仓库两份
 *   node scripts/insert-agents-rule.mjs --target <path>  # 只插指定文件
 *   node scripts/insert-agents-rule.mjs --check          # 只检查有没有，不写
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKUP_DIR = path.resolve(ROOT, '..', '_backups');
const MARK_START = '<!-- DSH-RULE:change-impact -->';
const MARK_END = '<!-- /DSH-RULE:change-impact -->';

export const RULE_BLOCK = `${MARK_START}
## 改动后必做：冲突与遗漏分析（2026-11-09 主人要求，刚性）

每次改完（代码 / 配置 / 脚本 / 文档），交付前必须回答两件事，并把结论写进给用户的说明里：

1. **会不会和原有逻辑冲突？** 列出被影响的调用方/读者（用 grep 找，不凭记忆）。
2. **有没有和这次改动相关、但需求里没提到的部分？** 找出来，补上或明确说“这次不做”。

为什么：2026-11-09 之前出过「即时通道」危机 —— 链路建了一半、没人接上，事后才发现。
**不要把它做成定时任务**：定时任务的上下文跟着会话走，会话满了会滚动归档，任务就丢了。
规则必须落在 AGENTS.md（每个会话自动注入），不能靠提醒。
${MARK_END}`;

const DEFAULT_TARGETS = [
  path.resolve(ROOT, '..', 'AGENTS.md'), // 工作区级
  path.join(ROOT, 'AGENTS.md')           // 仓库级
];

function backup(file) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(BACKUP_DIR, `${path.basename(file)}.bak-${stamp}`);
    fs.copyFileSync(file, dest);
    return dest;
  } catch { return ''; }
}

export function hasRule(text) {
  return String(text ?? '').includes(MARK_START);
}

export function insertRule(text) {
  const body = String(text ?? '');
  if (hasRule(body)) return { changed: false, text: body, reason: '已存在' };
  const prefix = body.trim() ? `${body.replace(/\s+$/, '')}\n\n` : '# AGENTS.md\n\n';
  return { changed: true, text: `${prefix}${RULE_BLOCK}\n`, reason: '已插入' };
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const at = args.indexOf('--target');
  const targets = at >= 0 && args[at + 1] ? [path.resolve(args[at + 1])] : DEFAULT_TARGETS;
  let changed = 0;
  for (const file of targets) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    const result = insertRule(text);
    if (!result.changed) {
      console.log(`跳过（已有规则）：${file}`);
      continue;
    }
    if (checkOnly) {
      console.log(`缺少规则：${file}`);
      changed += 1;
      continue;
    }
    const bak = text ? backup(file) : '';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, result.text, 'utf8');
    changed += 1;
    console.log(`已插入：${file}${bak ? `（备份 ${path.basename(bak)}）` : ''}`);
  }
  if (checkOnly && changed > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
