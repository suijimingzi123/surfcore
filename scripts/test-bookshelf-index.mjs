// SPDX-License-Identifier: MIT
// 书架索引（可选加速）：有索引走 FTS，没索引/没 sqlite 自动退回扫描
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  sqliteAvailable, listChapterFiles, buildBookshelfIndex, searchBookshelfIndex, createBookshelfSearch, defaultIndexFile,
} from '../memory-core/bookshelf-index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-'));
const shelf = path.join(tmp, '书架');
fs.mkdirSync(path.join(shelf, '测试书'), { recursive: true });
fs.writeFileSync(path.join(shelf, '测试书', '001.txt'), '第一章\n水门博士在这里讨论记忆与遗忘。', 'utf8');
fs.writeFileSync(path.join(shelf, '测试书', '002.txt'), '第二章\n陈博士提到了书架和索引。', 'utf8');

// ① 列章节
{
  const files = listChapterFiles(shelf);
  assert.equal(files.length, 2);
  assert.equal(files[0].book, '测试书');
  console.log('  ✅ 列章节');
}

// ② 有 sqlite 就建索引并查
if (sqliteAvailable()) {
  const indexFile = path.join(tmp, 'idx.db');
  const res = await buildBookshelfIndex({ shelfDir: shelf, indexFile });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.chapters, 2);
  const rows = searchBookshelfIndex({ indexFile, query: '水门', limit: 5 });
  assert.ok(rows.length >= 1, '应该有命中');
  assert.ok(String(rows[0].snippet).includes('水门'), '摘要里要有查询词');
  console.log('  ✅ 建索引 + FTS 查询（' + rows.length + ' 条）');

  // ③ provider 走索引
  const s = createBookshelfSearch({ indexFile });
  assert.equal(s.mode(), 'index');
  const r = await s.search('博士', { limit: 5 });
  assert.equal(r.mode, 'index');
  assert.ok(r.hits.length >= 1);
  console.log('  ✅ provider mode=index');
} else {
  console.log('  ⏭ 当前 Node 没有 node:sqlite，跳过索引测试（功能会走扫描）');
}

// ④ 没有索引 → 走 linearSearch 兜底
{
  const s = createBookshelfSearch({ indexFile: path.join(tmp, '不存在.db'), linearSearch: async () => [{ book: '测试书', name: '001.txt', snippet: '兜底' }] });
  assert.equal(s.mode(), 'scan');
  const r = await s.search('水门');
  assert.equal(r.mode, 'scan');
  assert.equal(r.hits[0].snippet, '兜底');
  console.log('  ✅ 无索引自动退回扫描（不影响可用性）');
}

// ⑤ 别人的目录结构：任意记忆根 + 任意书架名，不依赖仓库路径
{
  const otherRoot = path.join(tmp, '别人的记忆');
  const otherShelf = path.join(otherRoot, '书架');
  fs.mkdirSync(path.join(otherShelf, '别的书'), { recursive: true });
  fs.writeFileSync(path.join(otherShelf, '别的书', '001.txt'), '这里也提到水门。', 'utf8');
  const idx = defaultIndexFile(otherRoot);   // 索引落在记忆根里，不是仓库
  const built = await buildBookshelfIndex({ shelfDir: otherShelf, indexFile: idx });
  if (built.ok) {
    const rows = searchBookshelfIndex({ indexFile: idx, query: '水门', limit: 3 });
    assert.ok(rows.length >= 1, '别的目录结构也要能查到');
    console.log('  ✅ 任意记忆根/书架目录可用（索引在记忆根内）');
  } else {
    console.log('  ⏭ 建索引跳过：' + built.code);
  }
  // 没有书架 = 空结果，不是错误
  const empty = await buildBookshelfIndex({ shelfDir: path.join(tmp, '不存在'), indexFile: path.join(tmp, 'x.db') });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'shelf.missing');
  const s = createBookshelfSearch({ indexFile: path.join(tmp, 'x.db') });
  const r = await s.search('水门');
  assert.deepEqual(r.hits, []);
  console.log('  ✅ 没书架 → 空结果不报错');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('  ✅ 书架索引通过');
