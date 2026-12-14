// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// 剧情书库 MCP server（stdio）—— 给肥鱼查「泰拉文库」剧情用的分级检索。
//
// 为什么要分级：群里聊剧情时她只需要"知道大概"，不需要通读原文。
// 把 1200 万字塞进上下文是灾难，所以只暴露三类廉价操作：
//   · story_books    书架（分类 + 书名），默认只回一页
//   · story_chapters 目录（某本书的章节列表）
//   · story_search   全文检索，命中处只回前后 3 行
//   · story_read     读某一章的一小段（硬上限 4000 字）
//
// 安全边界：
//   · 只读索引里登记过的文件，book_id 必须命中索引；不接受任何路径参数。
//   · 单次返回硬上限，防止把整章原文灌进上下文。
//   · 不做任何写操作、不发网络请求。

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const HOME = process.env.USERPROFILE || os.homedir()
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')
const INDEX_FILE = process.env.STORY_INDEX_FILE || path.join(DSH_HOME, 'surfcore', 'books', 'index.json')

const MAX_READ_CHARS = 4000
const MAX_SEARCH_HITS = 8
const CONTEXT_LINES = 3

let index = null
function loadIndex() {
  if (index) return index
  const raw = fs.readFileSync(INDEX_FILE, 'utf8')
  index = JSON.parse(raw)
  return index
}

/** 文件行缓存：文件大、但同一本书在一次会话里通常只查一两次。 */
const lineCache = new Map()
function linesOf(book) {
  const key = book.file
  if (lineCache.has(key)) return lineCache.get(key)
  const text = fs.readFileSync(book.file, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  if (lineCache.size > 60) lineCache.clear() // 粗略上限，30MB 级语料够用
  lineCache.set(key, lines)
  return lines
}

function fmtList(items) {
  return items.join('\n')
}

const server = new McpServer({ name: 'story-safe', version: '0.1.0' })

server.tool(
  'story_books',
  '查剧本书架：列出已收录的剧情书（可按分类过滤）。参数 category 可选：主线剧情 / 干员密录 / 故事集 / 活动剧情。返回书名，用于后续 story_chapters。',
  {
    category: z.string().optional().describe('分类，留空则列全部'),
    keyword: z.string().optional().describe('按书名关键字过滤'),
    limit: z.number().int().min(1).max(60).optional().describe('最多返回多少本，默认 20'),
  },
  async ({ category, keyword, limit }) => {
    try {
      const idx = loadIndex()
      const lim = limit ?? 20
      let books = idx.books
      if (category) books = books.filter((b) => b.category.includes(String(category).trim()))
      if (keyword) {
        const k = String(keyword).trim()
        books = books.filter((b) => b.title.includes(k))
      }
      const total = books.length
      const page = books.slice(0, lim)
      const head = `共 ${total} 本${category ? `（${category}）` : ''}，显示前 ${page.length} 本：`
      const body = page.map((b) => `- ${b.title}｜${b.category}｜${b.chapters.length} 章｜${(b.chars / 10000).toFixed(1)} 万字`)
      const tail = total > page.length ? `\n（还有 ${total - page.length} 本，用 keyword 过滤或调大 limit）` : ''
      return { content: [{ type: 'text', text: `${head}\n${fmtList(body)}${tail}` }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `书架读取失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

server.tool(
  'story_chapters',
  '看某本书的目录：列出章节编号、场景名、关卡类型和字数。用 story_books 拿到书名后调用。',
  {
    book: z.string().describe('书名，例如「黑暗时代·上」或「淬火尘霾」'),
  },
  async ({ book }) => {
    try {
      const idx = loadIndex()
      const name = String(book).trim()
      const hit = idx.books.filter((b) => b.title === name).concat(idx.books.filter((b) => b.title.includes(name)))[0]
      if (!hit) return { content: [{ type: 'text', text: `没找到《${name}》，先用 story_books 查书名。` }], isError: true }
      const rows = hit.chapters.map((c) => `${c.no}. ${c.name}${c.stage ? `（${c.stage}）` : ''} · ${c.chars} 字`)
      const text = `《${hit.title}》${hit.category}，共 ${hit.chapters.length} 章，${(hit.chars / 10000).toFixed(1)} 万字\n${rows.join('\n')}\n\n要读某一章用 story_read(book="${hit.title}", chapter=编号)；想找某个词在哪儿用 story_search。`
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `目录读取失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

server.tool(
  'story_search',
  '在全部剧情文本里搜一个词（人名、地名、事件），返回命中的书名/章节/原文前后几行。适合群里聊到某段剧情时快速确认「这是哪一章、发生了什么」。',
  {
    query: z.string().describe('要搜的词，2~20 字，越具体越准'),
    limit: z.number().int().min(1).max(MAX_SEARCH_HITS).optional().describe('最多返回几条命中，默认 5'),
  },
  async ({ query, limit }) => {
    try {
      const idx = loadIndex()
      const q = String(query ?? '').trim()
      if (q.length < 2) return { content: [{ type: 'text', text: '关键词太短（至少 2 个字）。' }], isError: true }
      const lim = Math.min(limit ?? 5, MAX_SEARCH_HITS)
      // 检索顺序：主线 > 活动 > 故事集 > 干员密录。
      // 否则搜一个主角名，前几条全被「干员密录」占满，主线剧情反而搜不到——
      // 群里聊的一般是主线/活动里的桥段，不是某位干员的日常短篇。
      const CATEGORY_RANK = { 主线剧情: 0, 活动剧情: 1, 故事集: 2, 干员密录: 3 }
      const ordered = [...idx.books].sort((a, b) => (CATEGORY_RANK[a.category] ?? 9) - (CATEGORY_RANK[b.category] ?? 9))
      const hits = []
      for (const book of ordered) {
        if (hits.length >= lim) break
        let lines
        try { lines = linesOf(book) } catch { continue }
        let perBook = 0
        for (let i = 0; i < lines.length && hits.length < lim; i += 1) {
          if (perBook >= 2) break // 同一本最多 2 条，把名额让给别的书
          const line = lines[i]
          if (!line || !line.includes(q)) continue
          // 定位这一行属于哪一章
          let ch = null
          for (const c of book.chapters) { if (i >= c.lineFrom && i < c.lineTo) { ch = c; break } }
          if (!ch) continue
          const from = Math.max(ch.lineFrom, i - CONTEXT_LINES)
          const to = Math.min(ch.lineTo, i + CONTEXT_LINES + 1)
          const snippet = lines.slice(from, to).map((l) => l.trim()).filter(Boolean).join('\n')
          hits.push(`【${book.title}】第 ${ch.no} 章 ${ch.name}${ch.stage ? `（${ch.stage}）` : ''}（原文第 ${i + 1} 行）\n${snippet}`)
          perBook += 1
          i += 40 // 同一章里连续命中只取第一处，避免刷屏
        }
      }
      if (!hits.length) {
        return { content: [{ type: 'text', text: `没搜到「${q}」。换个更短的词，或先 story_books 看看有哪些书。` }] }
      }
      return { content: [{ type: 'text', text: `「${q}」命中 ${hits.length} 处：\n\n${hits.join('\n\n')}` }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `检索失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

server.tool(
  'story_read',
  '读某本书某一章的一小段原文（默认 1200 字，上限 4000 字）。只在需要具体台词或细节时用，别整章读——很费上下文。',
  {
    book: z.string().describe('书名'),
    chapter: z.number().int().min(1).describe('章节编号（见 story_chapters）'),
    offset: z.number().int().min(0).optional().describe('从这一章正文的第几个字开始，默认 0'),
    chars: z.number().int().min(200).max(MAX_READ_CHARS).optional().describe('最多读多少字，默认 1200'),
  },
  async ({ book, chapter, offset, chars }) => {
    try {
      const idx = loadIndex()
      const name = String(book).trim()
      const hit = idx.books.filter((b) => b.title === name).concat(idx.books.filter((b) => b.title.includes(name)))[0]
      if (!hit) return { content: [{ type: 'text', text: `没找到《${name}》。` }], isError: true }
      const ch = hit.chapters.find((c) => c.no === chapter)
      if (!ch) return { content: [{ type: 'text', text: `《${hit.title}》没有第 ${chapter} 章（共 ${hit.chapters.length} 章）。` }], isError: true }
      const lines = linesOf(hit)
      const body = lines.slice(ch.lineFrom, ch.lineTo).join('\n').trim()
      const off = offset ?? 0
      const len = Math.min(chars ?? 1200, MAX_READ_CHARS)
      const slice = body.slice(off, off + len)
      const more = off + slice.length < body.length
      const head = `《${hit.title}》第 ${ch.no} 章 ${ch.name}${ch.stage ? `（${ch.stage}）` : ''}｜全章 ${ch.chars} 字｜本次 ${off}~${off + slice.length}`
      const tail = more ? `\n\n（还有 ${body.length - off - slice.length} 字，想看继续用 offset=${off + slice.length}）` : ''
      return { content: [{ type: 'text', text: `${head}\n\n${slice}${tail}` }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `读取失败：${error?.message ?? error}` }], isError: true }
    }
  }
)

await server.connect(new StdioServerTransport())
