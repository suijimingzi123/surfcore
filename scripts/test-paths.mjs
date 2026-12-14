// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-paths.mjs —— 存储路径策略（2026-12-13 补规划）
 *
 * 钉住三件事：
 *   1) 记忆根**永远是绝对路径**（曾经误改成相对名，导致长期存档读不到）
 *   2) 默认解析到"已存在的那个目录"（旧机器 D:\大肥鱼记忆，新机器 ~/大肥鱼记忆）
 *   3) 环境变量 SURFCORE_MEMORY_DIR 能覆盖（通用性）
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mem = await import('file:///' + path.join(REPO, 'memory-core', 'paths.js').replace(/\\/g, '/'));
const archive = await import('file:///' + path.join(REPO, 'memory-core', 'memory-archive.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { if (cond) { pass += 1; console.log('  ✅ ' + name); } else { console.log('  ❌ ' + name); process.exitCode = 1; } };

const root = mem.resolveMemoryRoot();
ok(typeof root === 'string' && path.isAbsolute(root), '记忆根是绝对路径：' + root);
ok(fs.existsSync(root), '默认解析到已存在的目录');

const candidates = mem.memoryRootCandidates();
ok(candidates.length >= 2, '候选目录至少两个（用户目录 + 旧位置）');
ok(root.endsWith('大肥鱼记忆'), '目录名是 大肥鱼记忆');

ok(path.isAbsolute(String(archive.DEFAULT_ARCHIVE_DIR)), '存档默认目录是绝对路径');
ok(path.isAbsolute(String(archive.archiveDirOf({}))), 'archiveDirOf({}) 是绝对路径');

// 环境变量覆盖
const override = path.join(REPO, 'state', '__path_override__');
const out = execFileSync(process.execPath, ['-e', `import(process.argv[1]).then(m => console.log(m.resolveMemoryRoot()))`, 'file:///' + path.join(REPO, 'memory-core', 'paths.js').replace(/\\/g, '/')], {
  encoding: 'utf8',
  windowsHide: true,
  env: { ...process.env, SURFCORE_MEMORY_DIR: override },
}).trim();
ok(out === override, 'SURFCORE_MEMORY_DIR 可以覆盖：' + out);

console.log(`\n路径策略：${pass} 项通过`);
