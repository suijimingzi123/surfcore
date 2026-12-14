// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * bookshelf-index.js —— 书架检索（可选加速，2026-12-14）
 *
 * 定位：**纯工具，不假设任何路径/插件结构**。
 *   · 调用方把 shelfDir（书架目录）和 indexFile（索引放哪）传进来；
 *   · 没传 indexFile 就默认放在 `<书架父目录>/.surfcore-index/bookshelf.db`，
 *     写不进去（只读盘/权限）就自动退回逐文件扫描，不报错；
 *   · 没有书架目录 = 空结果，不是错误（别人的项目可能根本没有书架）。
 *
 * 为什么不用 FTS5：FTS5 对中文不分词（整段中文是一个 token），「水门」这种 2 字词查不到。
 * 用 SQLite 表 + LIKE 子串匹配：C 层扫描 58MB 约几十毫秒，任意长度关键词都能查。
 *
 * 兼容：
 *   · Node ≥22.5 有内置 node:sqlite，不需要下载
 *   · Node <22.5 → sqliteAvailable()=false，调用方自动走逐文件扫描（功能不变，只是慢）
 *   · 索引文件是生成物，不随仓库分发
 *
 * 可塑性：
 *   · 只暴露 mode() / search() / rebuild()，实现可整体替换
 *     （以后接 Meilisearch / 自写倒排，换掉 createBookshelfSearch 返回的对象即可）
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const BOOKSHELF_INDEX_VERSION = 3;

/** 本机 Node 有没有内置 sqlite。 */
export function sqliteAvailable() {
  try {
    const mod = require('node:sqlite');
    return Boolean(mod?.DatabaseSync);
  } catch {
    return false;
  }
}

/** 书架根目录：<记忆根>/书架（只拼路径，不假设记忆根在哪）。 */
export function shelfDirOf(memoryRoot) {
  return path.join(String(memoryRoot), '书架');
}

/**
 * 默认索引位置：<记忆根>/.surfcore-index/bookshelf.db
 * 放在记忆根里而不是代码仓库里 —— 仓库可能是只读的、也可能被别人装到别处。
 */
export function defaultIndexFile(memoryRoot) {
  return path.join(String(memoryRoot), '.surfcore-index', 'bookshelf.db');
}

/** 遍历书架的章节文件（只认 txt，忽略 _ 开头的目录/文件）。 */
export function listChapterFiles(shelfDir) {
  const out = [];
  if (!shelfDir || !fs.existsSync(shelfDir)) return out;
  const walk = (dir, book) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('_')) continue;
        walk(abs, book || entry.name);
      } else if (/\.txt$/i.test(entry.name) && !entry.name.startsWith('_')) {
        out.push({ book: book || path.basename(path.dirname(abs)), file: abs, name: entry.name });
      }
    }
  };
  walk(path.resolve(shelfDir), '');
  return out;
}

/** 建索引。返回统计；任何失败都带 code/hint，由调用方决定要不要管。 */
export async function buildBookshelfIndex({ shelfDir, indexFile }) {
  if (!sqliteAvailable()) {
    return { ok: false, code: 'sqlite.unavailable', error: '当前 Node 没有内置 node:sqlite（需要 ≥22.5）', hint: '升级 Node，或继续用逐文件扫描（功能不变，只是慢）' };
  }
  if (!shelfDir || !fs.existsSync(shelfDir)) {
    return { ok: false, code: 'shelf.missing', error: '没有书架目录：' + shelfDir, hint: '这不是错误——没有书架时检索会返回空' };
  }
  if (!indexFile) {
    return { ok: false, code: 'index.no-path', error: '没有指定索引文件位置', hint: '传 indexFile，或用 defaultIndexFile(memoryRoot)' };
  }
  const { DatabaseSync } = require('node:sqlite');
  try {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    fs.rmSync(indexFile, { force: true });
  } catch (error) {
    return { ok: false, code: 'index.unwritable', error: String(error?.message ?? error), hint: '目录不可写？换个 indexFile，或不用索引（会自动退回扫描）' };
  }
  const db = new DatabaseSync(indexFile);
  db.exec('PRAGMA journal_mode=OFF');
  db.exec('PRAGMA synchronous=OFF');
  db.exec('CREATE TABLE chapters (id INTEGER PRIMARY KEY, book TEXT, name TEXT, text TEXT)');

  const files = listChapterFiles(shelfDir);
  const insert = db.prepare('INSERT INTO chapters (book, name, text) VALUES (?, ?, ?)');
  let bytes = 0;
  let done = 0;
  db.exec('BEGIN');
  try {
    for (const f of files) {
      let text = '';
      try { text = fs.readFileSync(f.file, 'utf8'); } catch { continue; }
      bytes += Buffer.byteLength(text);
      insert.run(f.book, f.name, text);
      done += 1;
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    db.close();
    return { ok: false, code: 'index.build-failed', error: String(error?.message ?? error), hint: '删掉索引文件重试' };
  }
  db.close();
  const size = fs.existsSync(indexFile) ? fs.statSync(indexFile).size : 0;
  return { ok: true, chapters: done, sourceBytes: bytes, indexBytes: size, indexFile };
}

/** 查询：LIKE 子串匹配。索引不存在/读不了 → 抛错，由 provider 回落。 */
export function searchBookshelfIndex({ indexFile, query, limit = 5 }) {
  if (!sqliteAvailable()) throw new Error('node:sqlite 不可用');
  if (!indexFile || !fs.existsSync(indexFile)) throw new Error('索引不存在');
  const q = String(query ?? '').trim();
  if (!q) return [];
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(indexFile, { readOnly: true });
  try {
    const esc = q.replace(/[\\%_]/g, (m) => '\\' + m);
    const rows = db.prepare(
      "SELECT book, name, substr(text, max(1, instr(text, ?) - 60), 240) AS snip " +
      "FROM chapters WHERE text LIKE ? ESCAPE '\\' LIMIT ?"
    ).all(q, '%' + esc + '%', Math.max(1, Math.min(50, Number(limit) || 5)));
    return rows.map((r) => ({ book: r.book, name: r.name, snippet: String(r.snip ?? '').replace(/\s+/g, ' ') }));
  } finally {
    db.close();
  }
}

/**
 * 统一入口（可替换实现）。
 * @param {{indexFile?:string, linearSearch?:Function}} opts
 *   indexFile 不传 = 永远走 linearSearch（调用方不需要知道索引这回事）
 */
export function createBookshelfSearch({ indexFile, linearSearch } = {}) {
  return {
    mode() {
      return indexFile && sqliteAvailable() && fs.existsSync(indexFile) ? 'index' : 'scan';
    },
    async search(query, { limit = 5 } = {}) {
      if (this.mode() === 'index') {
        try {
          const rows = searchBookshelfIndex({ indexFile, query, limit });
          if (rows.length) return { mode: 'index', hits: rows };
        } catch {}
      }
      return { mode: 'scan', hits: typeof linearSearch === 'function' ? await linearSearch(query, { limit }) : [] };
    },
    rebuild: ({ shelfDir, indexFile: file = indexFile } = {}) => buildBookshelfIndex({ shelfDir, indexFile: file }),
  };
}
