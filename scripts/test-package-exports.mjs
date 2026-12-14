// SPDX-License-Identifier: MIT
// 包导出完整性（2026-12-14 事故：tiers.js 没从 index 导出，插件 import 失败→整个插件没加载）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const pluginDir = path.join(REPO, 'plugins', 'surfcore');

// 关键：脚本放在插件目录里，才能按包的 node_modules 解析 'surfcore-memory'
const probe = path.join(pluginDir, '.probe-exports.mjs');
const names = ['normalizeDockPayload', 'buildInfo', 'describeTier', 'listTiers', 'isTierId', 'inferRegion', 'resolveMemoryRoot'];
fs.writeFileSync(probe, 'import * as m from "surfcore-memory";\nconsole.log(JSON.stringify(Object.fromEntries(' + JSON.stringify(names) + '.map((n) => [n, typeof m[n]]))));\n', 'utf8');
try {
  const out = execFileSync(process.execPath, [probe], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const got = JSON.parse(out.trim().split('\n').pop());
  for (const n of names) assert.equal(got[n], 'function', 'surfcore-memory 缺少导出：' + n);
  console.log('  ✅ 包导出完整：' + names.join(', '));
} finally {
  try { fs.rmSync(probe, { force: true }); } catch {}
}
