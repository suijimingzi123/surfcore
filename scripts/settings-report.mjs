/**
 * settings-report.mjs —— 开关清单（命令行版，2026-12-13）
 *
 * 用途：
 *   · 现在：一条命令看清"每个开关是什么、来自哪、关掉会怎样"
 *   · 以后：窗口直接调同一份 schema（src/settings-schema.js），不重复写文案
 *
 * 用法：
 *   node scripts/settings-report.mjs            # 全表
 *   node scripts/settings-report.mjs --changed  # 只看被改过的
 *   node scripts/settings-report.mjs --problems # 只看校验问题
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSwitches, auditSwitches } from '../src/settings-schema.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const argv = process.argv.slice(2);
const ONLY_CHANGED = argv.includes('--changed');
const ONLY_PROBLEMS = argv.includes('--problems');

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const configs = {
  config: readJson(path.join(REPO, 'config.json')) ?? {},
  plugin: readJson(path.join(os.homedir(), '.dsh', 'surfcore', 'config.json')) ?? {},
};

const rows = resolveSwitches(configs);
const problems = auditSwitches(configs);

if (ONLY_PROBLEMS) {
  if (!problems.length) { console.log('✅ 没有发现问题'); process.exit(0); }
  for (const p of problems) console.log(`[${p.level}] ${p.key}：${p.message}`);
  process.exit(problems.some((p) => p.level === 'error') ? 2 : 0);
}

const shown = ONLY_CHANGED ? rows.filter((r) => r.overridden) : rows;
console.log(`功能开关（${shown.length} 个${ONLY_CHANGED ? '，仅显示被改过的' : ''}）\n`);

for (const r of shown) {
  const value = typeof r.value === 'boolean' ? (r.value ? '开' : '关') : String(r.value);
  console.log(`${r.overridden ? '★' : ' '} ${r.label}  【${r.key}】`);
  console.log(`    现在：${value}   来源：${r.source}   默认：${typeof r.default === 'boolean' ? (r.default ? '开' : '关') : r.default}`);
  console.log(`    管什么：${r.desc}`);
  console.log(`    关掉：${r.off}`);
  console.log('');
}

if (problems.length) {
  console.log(`⚠️ 校验问题 ${problems.length} 个：`);
  for (const p of problems) console.log(`   [${p.level}] ${p.key}：${p.message}`);
} else {
  console.log('✅ 校验通过（类型、枚举、废弃键都没问题）');
}
