// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * 长期记忆存档检索（只读）：把 `D:\大肥鱼记忆` 里的 txt 书架变成"她能查"的东西。
 *
 * 背景：记忆卡（600 条）只是"摘要"，原文都在导出的 txt 里（QQ 1707 条 / 18 天、B站 观看+日记）。
 * 0.8.9 里没有任何工具读这些文件，所以她"不确定先查记忆"是查不到的。本模块补上这一层。
 *
 * 设计约束：
 *   · **只读**：不写、不删、不移动任何文件；
 *   · **固定根目录**：只允许在 archiveDir 下按已知布局（QQ/full、b站）找文件，不接受任意路径（防穿越）；
 *   · **纯本地**：不联网、不调模型；
 *   · 中文按字面包含匹配（不做分词，宁可多召回）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveMemoryRoot } from './paths.js';

// 2026-12-13：路径收口到 paths.js（环境变量 → 已存在目录 → 用户目录），
// 旧机器上解析结果仍是 D:\大肥鱼记忆，行为不变；新机器自动落到 ~/大肥鱼记忆。
export const DEFAULT_ARCHIVE_DIR = resolveMemoryRoot();

/** 存档根目录：配置 > SURFCORE_MEMORY_ARCHIVE > paths.js 解析。 */
export function archiveDirOf(cfg) {
  const configured = String(cfg?.socialV2?.memoryArchive?.dir ?? '').trim();
  if (configured) return configured;
  const env = String(process.env.SURFCORE_MEMORY_ARCHIVE ?? '').trim();
  return env || DEFAULT_ARCHIVE_DIR;
}

/** 已知布局：QQ 原文按月日分文件；B站 是观看/日记/摘要。 */
const LAYOUT = [
  { source: 'qq', dir: 'QQ/full', ext: '.md' },
  // 2026-11-22：QQ 记忆改成「按日期一个文件夹，里面 原文.md / 总结.md / 记忆条目.md」，
  // 所以这里必须允许往下找一层，否则 `QQ\2026-11-22\原文.md` 又搜不到（老问题重演）。
  { source: 'qq', dir: 'QQ', ext: '.md', nested: 'date' },
  { source: 'bili', dir: 'b站', ext: '.md' },
  // 黑话书架：D:\大肥鱼记忆\黑话\<词>\意思.md / 用法.md（2026-11-10 加）
  { source: 'slang', dir: '黑话', ext: '.md', nested: true },
  // 书架：D:\大肥鱼记忆\书架\<书名>\*.txt（2026-11-11 加，按书名成书）
  { source: 'book', dir: '书架', ext: '.txt', nested: true },
  // 游戏记忆：D:\大肥鱼记忆\游戏\<游戏名>\*.md（2026-11-15 加）
  { source: 'game', dir: '游戏', ext: '.md', nested: true },
  // 每日日记（本地模型写的当日总结，2026-11-15 加）
  { source: 'diary', dir: '日记', ext: '.md', nested: false }
];

const DATE_RE = /(\d{4}-\d{2}-\d{2})/;

function listFiles(dir, source, ext, nested = false) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names) {
    const file = path.join(dir, name);
    let stat = null;
    try { stat = fs.statSync(file); } catch { continue; }
    if (stat.isDirectory() && nested) {
      // 两种嵌套布局：
      //   ① 书架/黑话（nested === true）：<词>/意思.md —— 把"词"当标题带进 snippet
      //   ② QQ 记忆（nested === 'date'）：<日期>/原文.md、<日期>/总结.md —— 目录名就是日期。
      //      'date' 模式下**只下钻日期目录**，否则会把 QQ/full 这种子目录也当"词"扫进来
      //      （date 恒为空 → days 过滤失效，测试直接挂）。
      const dirDate = DATE_RE.exec(name);
      if (nested === 'date' && !dirDate) continue;
      let inner = [];
      try { inner = fs.readdirSync(file); } catch { continue; }
      for (const sub of inner) {
        if (!sub.toLowerCase().endsWith(ext)) continue;
        const subFile = path.join(file, sub);
        try { if (!fs.statSync(subFile).isFile()) continue; } catch { continue; }
        if (dirDate) out.push({ file: subFile, source, name: `${name}/${sub}`, date: dirDate[1] });
        else out.push({ file: subFile, source, name: `${name}/${sub}`, date: '', word: name });
      }
      continue;
    }
    if (!stat.isFile() || !name.toLowerCase().endsWith(ext)) continue;
    const m = DATE_RE.exec(name);
    out.push({ file, source, name, date: m ? m[1] : '' });
  }
  return out;
}

/** 把一份 md 切成小节（导出格式是 `## HH:MM 谁 · 重要性 …`），带上所属日期。 */
export function splitSections(text, { file = '', date = '', source = 'qq' } = {}) {
  const body = String(text ?? '');
  const parts = body.split(/\n(?=##\s)/);
  const sections = [];
  for (const part of parts) {
    const chunk = part.trim();
    if (!chunk) continue;
    if (/^#\s/.test(chunk) && chunk.length < 200) continue; // 文件头（# 2026-11-05）不要
    sections.push({ file, date, source, text: chunk });
  }
  if (!sections.length && body.trim()) sections.push({ file, date, source, text: body.trim() });
  return sections;
}

/** 关键词切分：空白和常见中文标点，去重；中文按字面匹配，不做分词。 */
// 常见译名/写法不统一：搜索时把变体互相补上，避免"名字对不上就 0 条"。
const NAME_ALIASES = [
  ['爱蜜莉娅', '艾米莉亚', '艾米莉娅', '爱蜜莉亚', '爱蜜莉雅', '艾米丽娅', 'EMT'],
  ['雷姆', '蕾姆'],
  ['拉姆', '拉姆'],
  ['菜月昴', '昴', '菜月・昴'],
  ['碧翠丝', '贝阿特丽丝', '碧翠子', '贝蒂'],
  ['罗兹瓦尔', '罗兹瓦尔・L・梅札斯'],
  ['帕克', '帕克'],
  ['莱因哈鲁特', '莱因哈特', '莱茵哈鲁特'],
  ['库珥修', '库尔修', '库珥修・卡尔斯腾'],
  ['普莉希拉', '普莉希拉'],
  ['安娜塔西亚', '安娜斯塔西娅', '安娜'],
  ['艾姬多娜', '艾奇多娜', '强欲魔女'],
  ['培提其乌斯', '贝特鲁吉乌斯', '培提尔其乌斯'],
  ['加菲尔', '加菲尔・汀盖尔'],
  ['奥托', '奥托・苏文'],
  ['菲鲁特', '菲鲁特'],
  ['文森特', '文森・阿贝尔'],
  ['夏乌拉', '沙乌拉'],
];
const ALIAS_MAP = (() => {
  const m = new Map();
  for (const group of NAME_ALIASES) {
    for (const name of group) m.set(name, group.filter((x) => x !== name));
  }
  return m;
})();

export function queryTokens(query) {
  const tokens = [...new Set(String(query ?? '')
    .split(/[\s，。、；：,;:!?！？"“”'‘’()（）\[\]【】]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1))];
  const expanded = new Set(tokens);
  for (const token of tokens) {
    for (const alt of ALIAS_MAP.get(token) ?? []) expanded.add(alt);
  }
  return [...expanded];
}

function snippetOf(text, tokens, { max = 120 } = {}) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  let at = -1;
  for (const token of tokens) {
    const i = lower.indexOf(token.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, at - 20);
  const piece = flat.slice(start, start + max);
  return `${start > 0 ? '…' : ''}${piece}${start + max < flat.length ? '…' : ''}`;
}

function cutoffForDays(days, now) {
  const d = Number(days);
  if (!Number.isFinite(d) || d <= 0) return '';
  const t = new Date(now - d * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

/**
 * 检索长期记忆存档。
 * @param {object} opts
 * @param {string} opts.query     关键词（空格分隔=任一命中，按命中数排序）
 * @param {string} [opts.dir]     存档根目录
 * @param {number} [opts.days]    只看最近 N 天（0=全部）
 * @param {number} [opts.limit]   最多返回几条（默认 5，上限 20）
 * @param {'auto'|'qq'|'bili'} [opts.source]
 * @param {number} [opts.now]
 */
export function searchArchive({ query, dir = DEFAULT_ARCHIVE_DIR, days = 0, limit = 5, source = 'auto', now = Date.now() } = {}) {
  const tokens = queryTokens(query);
  if (!tokens.length) throw new Error('query 为空：要查什么？');
  const root = path.resolve(String(dir));
  const cutoff = cutoffForDays(days, now);
  const files = [];
  for (const item of LAYOUT) {
    if (source !== 'auto' && item.source !== source) continue;
    const abs = path.join(root, item.dir);
    if (!path.resolve(abs).startsWith(root)) continue; // 防穿越（布局是写死的，双保险）
    for (const f of listFiles(abs, item.source, item.ext, item.nested ?? false)) {
      if (cutoff && f.date && f.date < cutoff) continue;
      files.push(f);
    }
  }
  const seen = new Set();
  const hits = [];
  let chunks = 0;
  for (const f of files) {
    if (seen.has(f.file)) continue;
    seen.add(f.file);
    let text = '';
    try { text = fs.readFileSync(f.file, 'utf8'); } catch { continue; }
    for (const sec of splitSections(text, f)) {
      chunks += 1;
      const natural = tokens.reduce((n, token) => n + (sec.text.toLowerCase().includes(token.toLowerCase()) ? 1 : 0), 0);
      const wordHit = f.word && tokens.some((token) => f.word.toLowerCase().includes(token.toLowerCase()));
      const score = natural || (wordHit ? 0.5 : 0);
      if (!score) continue;
      // 自然命中用原文；只有"词本身命中"时把词补进摘要，避免整本书所有段落都被算命中。
      const body = natural ? sec.text : `【${f.word}】${sec.text}`;
      hits.push({
        source: f.source,
        date: f.date || (DATE_RE.exec(sec.text)?.[1] ?? ''),
        file: path.basename(f.file),
        score,
        snippet: snippetOf(body, tokens)
      });
    }
  }
  hits.sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date)));
  return {
    ok: true,
    query: String(query),
    tokens,
    scanned: { files: seen.size, chunks },
    hits: hits.slice(0, Math.max(1, Math.min(20, Number(limit) || 5)))
  };
}


/** 列出书架里有哪几本书、每本有哪些章节（给 qq_memory_search 的空 query 用）。 */
export function listBookshelf(dir) {
  const books = [];
  const shelf = path.join(dir, '书架');
  let names = [];
  try { names = fs.readdirSync(shelf, { withFileTypes: true }); } catch { return books; }
  for (const e of names) {
    if (!e.isDirectory() || e.name.startsWith('_')) continue;
    const bdir = path.join(shelf, e.name);
    let files = [];
    try { files = fs.readdirSync(bdir).filter((f) => f.toLowerCase().endsWith('.txt') && f !== '_目录.txt').sort(); } catch { continue; }
    books.push({ book: e.name, chapters: files.map((f) => f.replace(/\.txt$/i, '')) });
  }
  return books;
}


const RE0_KEYS = ['从零开始', '从零', 'rezero', 're0', 're:zero', '水门', '水門'];

/** 按书名（精确或包含）匹配书架里的书；匹配不到返回空。 */
export function findBooks(dir, name) {
  const books = listBookshelf(dir);
  const q = String(name ?? '').trim().toLowerCase();
  if (!q) return books;
  const norm = (s) => s.toLowerCase().replace(/[\s:：·・()（）\[\]【】]/g, '');
  const nq = norm(q);
  const exact = books.filter((b) => norm(b.book) === nq);
  if (exact.length) return exact;
  const part = books.filter((b) => norm(b.book).includes(nq) || nq.includes(norm(b.book)));
  if (part.length) return part;
  const isRe0 = RE0_KEYS.some((k) => nq.includes(k.replace(/\s/g, '')));
  if (isRe0) return books.filter((b) => /rezero/i.test(b.book));
  return [];
}

/** 读某本书的某一章：chapter 可以是序号（1 开始）或标题包含的词。 */
export function readBookChapter(dir, bookName, chapter) {
  const [b] = findBooks(dir, bookName);
  if (!b) return { error: `没有找到书「${bookName}」，现有：${listBookshelf(dir).map((x) => x.book).join(' / ')}` };
  const bdir = path.join(dir, '书架', b.book);
  const files = fs.readdirSync(bdir).filter((f) => f.toLowerCase().endsWith('.txt') && f !== '_目录.txt').sort();
  const sel = String(chapter ?? '').trim();
  const num = Number(sel);
  let file = null;
  if (Number.isInteger(num) && num >= 1 && num <= files.length) {
    file = files[num - 1];
  } else if (sel) {
    const hit = files.filter((f) => f.includes(sel) || f.replace(/\.txt$/i, '').includes(sel));
    if (hit.length === 1) file = hit[0];
    else if (hit.length > 1) return { book: b.book, ambiguity: hit.slice(0, 20) };
  }
  if (!file) return { book: b.book, list: files, total: files.length };
  const text = fs.readFileSync(path.join(bdir, file), 'utf8');
  return { book: b.book, file, text, total: files.length };
}
