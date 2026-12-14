// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * bookshelf-index.mjs —— 建书架全文索引（可选，2026-12-14）
 *
 *   node scripts/bookshelf-index.mjs            # 建索引
 *   node scripts/bookshelf-index.mjs --bench    # 建完顺手基准测试
 *   node scripts/bookshelf-index.mjs --query 水门   # 用索引查一个词
 *
 * 没有 node:sqlite 的机器：会明确提示并退出 0（不报错、不影响原有逐文件扫描）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBookshelfIndex, searchBookshelfIndex, sqliteAvailable, shelfDirOf, defaultIndexFile } from '../memory-core/bookshelf-index.js';
import { resolveMemoryRoot } from '../memory-core/paths.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const argv = process.argv.slice(2);
const memoryRoot = resolveMemoryRoot();
const shelfDir = shelfDirOf(memoryRoot);
const indexFile = process.env.SURFCORE_BOOKSHELF_INDEX || defaultIndexFile(memoryRoot);

if (!sqliteAvailable()) {
  console.log('当前 Node 没有内置 node:sqlite（需要 ≥22.5）。');
  console.log('不影响使用：qq_memory_search 会继续逐文件扫描，只是冷启动慢。');
  process.exit(0);
}
if (!fs.existsSync(shelfDir)) {
  console.log('没找到书架目录：' + shelfDir);
  process.exit(0);
}

const queryIdx = argv.indexOf('--query');
if (queryIdx >= 0) {
  const q = argv[queryIdx + 1] || '';
  if (!fs.existsSync(indexFile)) { console.log('索引还没建，先跑 node scripts/bookshelf-index.mjs'); process.exit(1); }
  const t0 = Date.now();
  const rows = searchBookshelfIndex({ indexFile, query: q, limit: 5 });
  console.log(`查询「${q}」：${rows.length} 条，${Date.now() - t0}ms`);
  for (const r of rows) console.log(`  《${r.book}》${r.name}\n    ${r.snippet.slice(0, 120)}`);
  process.exit(0);
}

console.log('书架：' + shelfDir);
console.log('建索引中（58MB 大约 1~2 分钟）…');
const t0 = Date.now();
const res = await buildBookshelfIndex({ shelfDir, indexFile });
if (!res.ok) {
  console.log('失败：' + res.error + '（' + res.hint + '）');
  process.exit(res.code === 'sqlite.unavailable' ? 0 : 1);
}
console.log(`完成：${res.chapters} 章，原文 ${(res.sourceBytes / 1048576).toFixed(1)}MB → 索引 ${(res.indexBytes / 1048576).toFixed(1)}MB，${Date.now() - t0}ms`);

if (argv.includes('--bench')) {
  for (const q of ['水门', '博士', '陈']) {
    const t1 = Date.now();
    const rows = searchBookshelfIndex({ indexFile, query: q, limit: 5 });
    console.log(`  索引查询「${q}」：${rows.length} 条 / ${Date.now() - t1}ms`);
  }
}
