#!/usr/bin/env node
/**
 * qq-raw-export.mjs —— 把 QQ 原始消息（memory-inbox.jsonl）按天导出成
 * `<记忆目录>\QQ\raw-YYYY-MM-DD.md`，让 `qq_memory_search(source="qq")` 能查到「当天原文」。
 *
 * 为什么要单独一份：
 *   · `tools/memory-export.mjs` 导出的是**记忆记录**（memory-card），会被 600 条上限淘汰，
 *     不能当原文用（2026-11-20 实测：11-08 之后每天只剩 1~8 条）。
 *   · inbox 才是**原始消息**，一条不少。
 *   · 写到 `QQ/raw-*.md`（`QQ` 目录的直接子文件），检索的 LAYOUT 里有
 *     `{ source: 'qq', dir: 'QQ', ext: '.md' }` 这一条，所以能立刻搜到，**不用重启 DSH**。
 *     （不写进 `QQ/full/`：那个目录每天被 memory-export 整份重写，会被覆盖。）
 *
 * 用法：node scripts/qq-raw-export.mjs [--dry]
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { characterMemoryFiles } from '../src/platform/character-store.js';
import path from 'node:path'
import os from 'node:os'

const DRY = process.argv.includes('--dry')
const HOME = process.env.USERPROFILE || os.homedir()
const REPO_DIR = process.env.SURFCORE_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')
const MEM_DIR = process.env.QQ_MEM_DIR || characterMemoryFiles({ env: { ...process.env, DSH_HOME } }).dir
const MEMORY_ROOT = process.env.SURFCORE_MEMORY_ROOT || (fs.existsSync('D:\\大肥鱼记忆') ? 'D:\\大肥鱼记忆' : path.join(HOME, '大肥鱼记忆'));
const OUT = process.env.QQ_RAW_OUT || path.join(MEMORY_ROOT, 'QQ')
const MAX_DAYS = Number(process.env.QQ_RAW_DAYS ?? 30)

const INBOX_FILES = [
  path.join(MEM_DIR, 'memory-inbox.jsonl.1'),
  path.join(MEM_DIR, 'memory-inbox.jsonl'),
]

const pad = (n) => String(n).padStart(2, '0')
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

const byDay = new Map()
const seen = new Set()

for (const file of INBOX_FILES) {
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { continue }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    const at = Date.parse(String(o?.at ?? ''))
    if (!Number.isFinite(at)) continue
    const d = new Date(at)
    const day = dayOf(d)
    const who = o.isSelf === true ? '肥鱼' : (o.isOwner === true ? '主人' : String(o.sender || '群友'))
    const body = String(o.text ?? '').replace(/\r/g, '').trim()
    if (!body) continue
    const key = `${day}|${hhmm(d)}|${o.senderId ?? ''}|${body}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!byDay.has(day)) byDay.set(day, [])
    byDay.get(day).push({
      at,
      hh: hhmm(d),
      who,
      body,
      where: o.private === true ? '私聊' : (o.groupName ? `群 ${o.groupName}` : '群聊'),
    })
  }
}

// ── 第二份：state/related/*.jsonl（scripts/related-archive.mjs 采的"和她有关的原文"）──
// 为什么要这份：related-archive 一直在跑（计划任务 SurfCore-相关消息采集），
// 但它的输出在仓库的 state/related/ 下，而检索工具（src/memory-archive.js 的 LAYOUT）
// 只扫 <记忆根>\，两边没接上 → 她的原文一直存着却搜不到。
const RELATED_DIR = process.env.QQ_RELATED_DIR || path.join(MEMORY_ROOT, 'QQ', '_原文')
const relatedByDay = new Map()
try {
  for (const name of fs.readdirSync(RELATED_DIR)) {
    const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)
    if (!m) continue
    const day = m[1]
    let raw = ''
    try { raw = fs.readFileSync(path.join(RELATED_DIR, name), 'utf8') } catch { continue }
    const list = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let r; try { r = JSON.parse(line) } catch { continue }
      const t = Number(r?.t)
      if (!Number.isFinite(t)) continue
      const body = String(r.text ?? '').replace(/\r/g, '').trim()
      if (!body) continue
      const d = new Date(t)
      const who = r.self === true ? '肥鱼' : (r.owner === true ? '主人' : String(r.who || '群友'))
      list.push({ at: t, hh: hhmm(d), who, body, where: String(r.key || '').startsWith('private:') ? '私聊' : '群聊' })
    }
    if (list.length) relatedByDay.set(day, list)
  }
} catch {}
for (const day of [...relatedByDay.keys()].sort()) {
  const list = relatedByDay.get(day).sort((a, b) => a.at - b.at)
  const lines = [`# ${day} · 和她有关的原文（related-archive）`, '', `共 ${list.length} 条`, '']
  for (const m of list) {
    lines.push(`## ${m.hh} ${m.who}${m.where === '私聊' ? '' : ' · 群聊'}`)
    lines.push(m.body)
    lines.push('')
  }
  const out = path.join(OUT, `related-${day}.md`)
  if (!DRY) {
    fs.mkdirSync(OUT, { recursive: true })
    fs.writeFileSync(out, `${lines.join('\n')}\n`, 'utf8')
  }
  console.log(`${DRY ? '[dry] ' : ''}related ${day}: ${list.length} 条 → ${out}`)
}

const days = [...byDay.keys()].sort().slice(-Math.max(1, MAX_DAYS))
let writtenDays = 0
let writtenMsgs = 0
for (const day of days) {
  const list = byDay.get(day).sort((a, b) => a.at - b.at)
  const lines = [`# ${day} · QQ 原文`, '', `共 ${list.length} 条（原始消息，未筛选）`, '']
  for (const m of list) {
    lines.push(`## ${m.hh} ${m.who}${m.where === '私聊' ? '' : ' · ' + m.where}`)
    lines.push(m.body)
    lines.push('')
  }
  const out = path.join(OUT, `raw-${day}.md`)
  if (!DRY) {
    fs.mkdirSync(OUT, { recursive: true })
    fs.writeFileSync(out, `${lines.join('\n')}\n`, 'utf8')
  }
  writtenDays += 1
  writtenMsgs += list.length
  console.log(`${DRY ? '[dry] ' : ''}${day}: ${list.length} 条 → ${out}`)
}
console.log(`\n共 ${writtenMsgs} 条消息 / ${writtenDays} 天${DRY ? '（--dry 未写盘）' : ''}`)
