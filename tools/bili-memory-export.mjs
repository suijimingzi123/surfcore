#!/usr/bin/env node
// bili-memory-export.mjs —— 把 B站 这边的记忆导出成 txt（磁盘换 token，和 QQ 那套一样）。
//
// 数据源（角色目录）：
//   bili/watch-history.jsonl   看过的视频（客观）
//   bili/whale-diary.md        她自己的日记（主观）
//   bili/bili-memory.md        公开经历摘要（桥接生成）
//   bili/scores.json           打分
//
// 输出到 <记忆目录>\b站\：
//   watch.md / diary.md / memory.md / scores.md / README.md
//
// 用法：node tools/bili-memory-export.mjs [--out D:\...] [--dry]

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const HOME = process.env.USERPROFILE || os.homedir()
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')
const BILI = opt('src', path.join(DSH_HOME, 'surfcore', 'characters', 'char-mvtlbkwp', 'bili'))
const OUT = opt('out', 'D:\\大肥鱼记忆\\b站')
const DRY = argv.includes('--dry')

const read = (f, fb = '') => { try { return fs.readFileSync(path.join(BILI, f), 'utf8') } catch { return fb } }
const dayOf = (iso) => String(iso ?? '').slice(0, 10)
const hhmm = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '--:--' : d.toTimeString().slice(0, 5) }

// 1) 观看历史按天
const rows = read('watch-history.jsonl').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const byDay = new Map()
for (const r of rows) {
  const d = dayOf(r.at)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
  if (!byDay.has(d)) byDay.set(d, [])
  byDay.get(d).push(r)
}
const watchLines = ['# 看过的视频', '', `共 ${rows.length} 条`, '']
for (const [d, list] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  watchLines.push(`## ${d}（${list.length} 条）`)
  for (const r of list) {
    const score = r.score != null ? ` · 打分 ${r.score}` : ''
    watchLines.push(`- ${hhmm(r.at)} 《${r.title}》 @${r.up ?? ''}${score}（${r.source ?? ''}）`)
  }
  watchLines.push('')
}
const watchText = `${watchLines.join('\n')}\n`

// 2) 其它文件直接搬
const diaryText = read('whale-diary.md')
const memoryText = read('bili-memory.md')
let scoresText = '# 打分记录\n\n'
try {
  const s = JSON.parse(read('scores.json', '{}'))
  const items = Object.entries(s).flatMap(([bv, arr]) => (Array.isArray(arr) ? arr.map((x) => ({ bv, ...x })) : []))
  scoresText += items.map((x) => `- ${dayOf(x.at)} ${x.bv} ${x.score}/20 ${String(x.reason ?? '').slice(0, 80)}`).join('\n') || '（无）'
  scoresText += '\n'
} catch { scoresText += '（读取失败）\n' }

const readme = `# B站 记忆存档

和 QQ 那套一样：磁盘换 token，平时不进上下文，需要时才检索。

- \`watch.md\` —— 看过的每一条视频（时间/标题/UP/打分）
- \`diary.md\` —— 她自己的日记（鲸鱼日记）
- \`memory.md\` —— 公开经历摘要（自动生成）
- \`scores.md\` —— 打分记录

最后导出：${new Date().toLocaleString('sv-SE')}
来源：${BILI}
`

if (DRY) {
  console.log('--dry：未写盘')
  console.log('观看', rows.length, '条 /', byDay.size, '天；日记', diaryText.length, '字；摘要', memoryText.length, '字')
  process.exit(0)
}

fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'watch.md'), watchText, 'utf8')
if (diaryText) fs.writeFileSync(path.join(OUT, 'diary.md'), diaryText, 'utf8')
if (memoryText) fs.writeFileSync(path.join(OUT, 'memory.md'), memoryText, 'utf8')
fs.writeFileSync(path.join(OUT, 'scores.md'), scoresText, 'utf8')
fs.writeFileSync(path.join(OUT, 'README.md'), readme, 'utf8')

const size = fs.readdirSync(OUT).reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0)
console.log(`✓ 导出到 ${OUT}`)
console.log(`  观看 ${rows.length} 条 / ${byDay.size} 天 · 日记 ${diaryText.length} 字 · 摘要 ${memoryText.length} 字`)
console.log(`  合计 ${(size / 1024).toFixed(1)} KB`)
