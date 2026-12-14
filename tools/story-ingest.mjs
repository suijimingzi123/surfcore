#!/usr/bin/env node
// story-ingest.mjs —— 把「泰拉文库」风格的剧情 txt 建成可分级检索的书架索引（零模型开销）。
//
// 输入格式（每个文件都一样）：
//   泰拉文库 / Terra Library
//   <书名>
//   （空行）
//   目录 / Contents
//   <关卡号> · <行动前|行动后|幕间> · <场景名>      ← 每行一章
//   （空行）
//   正文 / Story
//   ================================================
//   <场景名>
//   <关卡号> · <类型>
//   ================================================
//   正文若干行（角色名：台词 / 旁白）
//
// 输出：$DSH_HOME/surfcore/books/index.json
//   { version, builtAt, source, stats, books:[{ id, category, title, file, chars, lines,
//     chapters:[{ no, name, stage, lineFrom, lineTo, chars }] }] }
//
// 用法：
//   node tools/story-ingest.mjs                       # 默认扫 D:\feiyu\fuzu\qita
//   node tools/story-ingest.mjs --src "D:\其他目录" --out "C:\...\index.json"
//   node tools/story-ingest.mjs --dry                 # 只统计不落盘
//
// 退出码：0 正常；1 源目录读不了 / 解析结果为空。

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const flag = (name) => argv.includes(`--${name}`)

const HOME = process.env.USERPROFILE || os.homedir()
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')
const SRC = opt('src', 'D:\\feiyu\\fuzu\\qita')
const OUT = opt('out', path.join(DSH_HOME, 'surfcore', 'books', 'index.json'))
const DRY = flag('dry')

/** 解析单个 txt。解析不出章节也保留（当整本一章），不丢文件。 */
function parseFile(file, category) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  const base = path.basename(file, '.txt')
  const title = (lines[1] ?? base).trim() || base

  const tocStart = lines.findIndex((l) => /目录\s*\/\s*Contents/i.test(l))
  const bodyStart = lines.findIndex((l) => /正文\s*\/\s*Story/i.test(l))
  const toc = []
  if (tocStart >= 0) {
    const end = bodyStart > tocStart ? bodyStart : Math.min(lines.length, tocStart + 200)
    for (const l of lines.slice(tocStart + 1, end)) {
      const s = l.trim()
      if (s) toc.push(s)
    }
  }

  // 分隔线成对；第一对之间是第一章标题块
  const seps = []
  for (let i = 0; i < lines.length; i += 1) if (/^[=\-—]{3,}$/.test(lines[i].trim())) seps.push(i)
  const chapters = []
  for (let k = 0; k + 1 < seps.length; k += 2) {
    const open = seps[k]
    const close = seps[k + 1]
    const head = lines.slice(open + 1, close).map((l) => l.trim()).filter(Boolean)
    const name = head[0] ?? `第 ${chapters.length + 1} 节`
    const stage = head[1] ?? ''
    const lineFrom = close + 1
    const lineTo = k + 2 < seps.length ? seps[k + 2] : lines.length
    const chars = lines.slice(lineFrom, lineTo).join('').length
    chapters.push({ no: chapters.length + 1, name, stage, lineFrom, lineTo, chars })
  }
  // 没有分隔线：整本当一章
  if (!chapters.length) {
    const from = bodyStart >= 0 ? bodyStart + 1 : 0
    chapters.push({ no: 1, name: title, stage: '', lineFrom: from, lineTo: lines.length, chars: text.length })
  }

  return {
    id: `${category}/${base}`,
    category,
    title,
    file: path.resolve(file),
    chars: text.length,
    lines: lines.length,
    tocCount: toc.length,
    chapters,
  }
}

if (!fs.existsSync(SRC)) {
  console.error(`✗ 源目录不存在：${SRC}`)
  process.exit(1)
}

const books = []
for (const entry of fs.readdirSync(SRC, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const dir = path.join(SRC, entry.name)
  for (const f of fs.readdirSync(dir)) {
    if (!f.toLowerCase().endsWith('.txt')) continue
    try {
      books.push(parseFile(path.join(dir, f), entry.name))
    } catch (error) {
      console.error(`! 解析失败 ${entry.name}/${f}: ${error?.message ?? error}`)
    }
  }
}
books.sort((a, b) => a.id.localeCompare(b.id, 'zh'))

const stats = {
  books: books.length,
  chapters: books.reduce((n, b) => n + b.chapters.length, 0),
  chars: books.reduce((n, b) => n + b.chars, 0),
  categories: [...new Set(books.map((b) => b.category))].map((c) => ({
    category: c,
    books: books.filter((b) => b.category === c).length,
    chapters: books.filter((b) => b.category === c).reduce((n, b) => n + b.chapters.length, 0),
  })),
}
// 目录条数与实际章节数差太多 → 说明格式变了，值得看一眼（不阻断）
const mismatch = books.filter((b) => b.tocCount && Math.abs(b.tocCount - b.chapters.length) > 1)

console.log(`来源   ${SRC}`)
console.log(`书目   ${stats.books} 本（${stats.categories.map((c) => `${c.category} ${c.books}`).join(' · ')}）`)
console.log(`章节   ${stats.chapters} 章`)
console.log(`字数   ${(stats.chars / 10000).toFixed(1)} 万字 ≈ ${Math.round(stats.chars / 1.6 / 10000)} 万 token`)
if (mismatch.length) console.log(`⚠️ 目录/章节数不一致 ${mismatch.length} 本，例：${mismatch.slice(0, 3).map((b) => `${b.title}(${b.tocCount} vs ${b.chapters.length})`).join('，')}`)

if (DRY) {
  console.log('（--dry：未写盘）')
  process.exit(0)
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
const payload = {
  version: 1,
  builtAt: new Date().toISOString(),
  source: SRC,
  stats,
  books,
}
fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 1)}\n`, 'utf8')
console.log(`\n✓ 已写入 ${OUT}（${(fs.statSync(OUT).size / 1024 / 1024).toFixed(2)} MB）`)
