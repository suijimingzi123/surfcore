#!/usr/bin/env node
// memory-export.mjs —— 把记忆卡全量导出成按天分文件的 txt（磁盘当长期记忆，省 token）。
//
// 为什么要有它：
//   记忆卡（memory-card.json）是**工作副本**，会压缩、会遗忘、以后还可能做"重复合并"。
//   一旦合并错了，没有真相可回。所以要先把全量落成人类可读的 txt：
//     <记忆目录>\full\YYYY-MM-DD.md    每天一个文件，append-only 语义（重跑会重写当天）
//     D:\大肥鱼记忆\index.json            按天的条数/重要性分布 + 关键词倒排
//
// 数据源：memory-card-full.jsonl（append-only 全量）+ memory-card.json（工作卡，补齐漏项）
//
// 用法：
//   node tools/memory-export.mjs                 # 导出到默认目录
//   node tools/memory-export.mjs --out "D:\x" --dry
//
// 退出码：0 正常；1 数据源读不了。

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const DRY = argv.includes('--dry')
const HOME = process.env.USERPROFILE || os.homedir()
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')
const CARD_DIR = opt('src', path.join(DSH_HOME, 'surfcore', 'characters', 'char-mvtlbkwp', 'memory'))
const OUT = opt('out', 'D:\\大肥鱼记忆\\QQ')

const fullFile = path.join(CARD_DIR, 'memory-card-full.jsonl')
const cardFile = path.join(CARD_DIR, 'memory-card.json')

if (!fs.existsSync(fullFile) && !fs.existsSync(cardFile)) {
  console.error(`✗ 找不到记忆数据：${CARD_DIR}`)
  process.exit(1)
}

/** 读全量 JSONL（坏行跳过）。 */
function readJsonl(file) {
  const out = []
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch { /* 半行损坏，跳过 */ }
  }
  return out
}

const all = new Map()
for (const r of readJsonl(fullFile)) if (r && r.id) all.set(String(r.id), r)
// 工作卡补齐：有些记录还没进 full.jsonl
try {
  const card = JSON.parse(fs.readFileSync(cardFile, 'utf8'))
  for (const r of card?.records ?? []) if (r && r.id && !all.has(String(r.id))) all.set(String(r.id), r)
} catch { /* 卡坏了也能靠 full 导出 */ }

const records = [...all.values()].filter((r) => r.createdAt || r.lastSeenAt)
const dayOf = (r) => String(r.createdAt ?? r.lastSeenAt ?? '').slice(0, 10)

const byDay = new Map()
for (const r of records) {
  const d = dayOf(r)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
  if (!byDay.has(d)) byDay.set(d, [])
  byDay.get(d).push(r)
}

const KIND_LABEL = { owner: '主人', event: '事件', promise: '约定', conflict: '冲突', emotion: '情绪', firstMeet: '初次相遇' }
const hhmm = (r) => {
  const iso = r.createdAt ?? r.lastSeenAt ?? ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '--:--' : d.toTimeString().slice(0, 5)
}
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

const index = { exportedAt: new Date().toISOString(), source: CARD_DIR, days: {} }
let written = 0
let totalChars = 0

for (const [day, list] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
  const lines = [`# ${day}`, '', `共 ${list.length} 条`, '']
  for (const r of list) {
    const kind = KIND_LABEL[r.kind] ?? r.kind ?? '记录'
    // 说话人和类别重名时不重复（"主人 · 主人 ·"）
    const who = r.speaker && r.speaker !== kind ? `${r.speaker} · ` : ''
    const imp = r.importance != null ? `重要性 ${r.importance}` : '重要性 -'
    const clarity = r.clarity === 'fuzzy' ? '模糊' : r.clarity === 'forgotten' ? '已忘' : '清晰'
    const pin = r.pinned ? ' · 置顶' : ''
    lines.push(`## ${hhmm(r)} ${kind} · ${who}${imp} · ${clarity}${pin}`)
    lines.push(oneLine(r.text) || '(空)')
    if (r.botReply) lines.push(`> 她回：${oneLine(r.botReply)}`)
    lines.push('')
  }
  const text = `${lines.join('\n')}\n`
  totalChars += text.length
  if (!DRY) {
    // 2026-11-22：直接写进按日期的文件夹（和 原文.md / 总结.md 放一起）
    fs.mkdirSync(path.join(OUT, day), { recursive: true })
    fs.writeFileSync(path.join(OUT, day, '记忆条目.md'), text, 'utf8')
  }
  written += 1
  index.days[day] = {
    records: list.length,
    avgImportance: Math.round(list.reduce((n, r) => n + (Number(r.importance) || 0), 0) / list.length),
    pinned: list.filter((r) => r.pinned).length,
  }
}

if (!DRY) {
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  fs.writeFileSync(path.join(OUT, 'README.md'), [
    '# 记忆存档',
    '',
    '这个目录是**长期记忆的真相**，磁盘换 token：平时不进上下文，需要时才检索。',
    '',
    '- `full/YYYY-MM-DD.md` —— 当天全部记录（原文，append-only 语义）',
    '- `daily/YYYY-MM-DD.md` —— 当天她自己/系统精炼的一条（可缺）',
    '- `index.json` —— 每天条数、平均重要性、置顶数',
    '',
    `最后导出：${index.exportedAt}`,
    `来源：${CARD_DIR}`,
    '',
  ].join('\n'), 'utf8')
}

console.log(`记录 ${records.length} 条，覆盖 ${written} 天`)
console.log(`输出 ${(totalChars / 10000).toFixed(1)} 万字 → ${OUT}${DRY ? '（--dry 未写盘）' : ''}`)
const days = Object.entries(index.days).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 5)
console.log('最近 5 天:', days.map(([d, v]) => `${d}(${v.records}条/均分${v.avgImportance})`).join('  '))
