// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * dsh-post-upgrade.mjs —— DSH 升级后自检（2026-12-14）
 *
 *   node scripts/dsh-post-upgrade.mjs
 *
 * 检查（任一 ❌ 都要修，别带着发）：
 *   1. app.asar 是否被覆盖（会话护栏补丁没了 → 需要重打）
 *   2. profile 里 surfcore bundle / MCP 条目是否还在
 *   3. 插件能否 import（包导出完整）
 *   4. pre-restart-check（cookie/语法/链接）
 *   5. 记忆卡/分区是否可读
 */

import fs from 'node:fs';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME = process.env.USERPROFILE || process.env.HOME || '';
const DSH_HOME = path.join(HOME, '.dsh');
const node = process.execPath;
const issues = [];
const ok = (label) => console.log('✅ ' + label);
const bad = (label, hint) => { console.log('❌ ' + label + (hint ? ' → ' + hint : '')); issues.push(label); };

// 1) app.asar 补丁
try {
  const asar = ['D:\\feiyu\\resources\\app.asar', 'D:\\deepseek\\resources\\app.asar'].find((p) => fs.existsSync(p));
  if (!asar) bad('找不到 app.asar');
  else {
    const { spawnSync } = await import('node:child_process');
    const r0 = spawnSync(node, [path.join(REPO, 'scripts', 'patch-dsh-session-guard.mjs'), '--check'], { encoding: 'utf8', timeout: 60000 });
    const out = String(r0.stdout || '') + String(r0.stderr || '');
    if (/状态：patched/.test(out)) ok('会话护栏补丁在');
    else bad('会话护栏补丁丢了（升级覆盖）', 'node scripts/patch-dsh-session-guard.mjs --apply');
  }
} catch (e) { bad('读 app.asar 失败：' + e.message); }

// 2) profile 条目
try {
  const pkgPath = path.join(DSH_HOME, 'profiles', 'desktop', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
  const bundles = JSON.stringify(pkg.bundles || pkg.dependencies || {});
  if (bundles.includes('surfcore')) ok('profile 里有 surfcore');
  else bad('profile 里没有 surfcore', 'node scripts/setup-dsh.mjs desktop');
  const patchFile = [path.join(DSH_HOME, 'cordis.patch.yml'), path.join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml')].find((x) => fs.existsSync(x));
  const patched = fs.readFileSync(patchFile, 'utf8');
  const mcpCount = (patched.match(/^\s*-?\s*id:\s*mcp-/gm) || []).length;
  if (mcpCount >= 5) ok('MCP 条目 ' + mcpCount + ' 条');
  else bad('MCP 条目只剩 ' + mcpCount + ' 条（应 5 条）', 'node scripts/setup-dsh.mjs desktop');
} catch (e) { bad('读 profile 失败：' + e.message); }

// 3) 插件包导出
try {
  const out = execFileSync(node, [path.join(REPO, 'scripts', 'test-package-exports.mjs')], { encoding: 'utf8', timeout: 60000 });
  ok('插件包导出完整');
} catch (e) { bad('插件包导出失败：' + String(e.stdout || e.message).slice(0, 160)); }

// 4) 重启前检查
try {
  const out = execFileSync(node, [path.join(REPO, 'scripts', 'pre-restart-check.mjs')], { encoding: 'utf8', timeout: 120000 });
  if (out.includes('全部通过')) ok('pre-restart-check 通过');
  else bad('pre-restart-check 有问题', '看输出里 ❌ 项');
} catch (e) { bad('pre-restart-check 失败：' + String(e.stdout || e.message).slice(0, 160)); }

// 5) 记忆卡
try {
  const cardPath = characterMemoryFiles({ env: { ...process.env, DSH_HOME } }).card;
  const card = JSON.parse(fs.readFileSync(cardPath, 'utf8').replace(/^\uFEFF/, ''));
  const n = Array.isArray(card.records) ? card.records.length : 0;
  if (n > 0) ok('记忆卡可读（' + n + ' 条）');
  else bad('记忆卡是空的');
} catch (e) { bad('记忆卡读不了：' + e.message); }

console.log('');
if (issues.length) {
  console.log('结论：❌ ' + issues.length + ' 项要修，修完再重启 DSH。');
  process.exit(1);
}
console.log('结论：✅ 升级后检查全过，可以重启 DSH。');
