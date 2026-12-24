/**
 * soak-check.mjs —— 长跑体检（2026-12-13）
 *
 * 目的：终检不只看"现在对不对"，还要看**跑久了会不会烂**。
 *
 * 它做三件事：
 *   1) 快照：进程内存、关键文件体积、记录数、隔离区文件数
 *   2) 对比：跟上次基线比，算出"每小时增长"
 *   3) 模拟：用纯函数把记忆系统按 now+30/90/365 天算一遍，看不看得住
 *
 * 用法：
 *   node scripts/soak-check.mjs                 # 只打印当前快照
 *   node scripts/soak-check.mjs --save          # 存为基线
 *   node scripts/soak-check.mjs --compare       # 与基线对比增长
 *   node scripts/soak-check.mjs --simulate      # 模拟 30/90/365 天
 */
import fs from 'node:fs';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const STATE = path.join(REPO, 'state');
const BASE = path.join(STATE, 'soak-baseline.json');
const MEM = characterMemoryFiles().dir;
const argv = process.argv.slice(2);

const sizeOf = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };
const countFiles = (dir) => { try { return fs.readdirSync(dir).length; } catch { return 0; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

// ── 进程内存（按名字找，拿不到就记 0）──
function procMem(name) {
  try {
    const { execFileSync } = require('node:child_process');
    return 0;
  } catch { return 0; }
}
async function procMemAsync(names) {
  const { execFileSync } = await import('node:child_process');
  const out = {};
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      names.map((n) => `try { (Get-Process -Name '${n}' -ErrorAction Stop | Measure-Object -Property WorkingSet64 -Sum).Sum } catch { 0 }`).join(';'),
    ], { encoding: 'utf8', timeout: 20000 });
    const nums = raw.trim().split(/\r?\n/).map((x) => Number(x) || 0);
    names.forEach((n, i) => { out[n] = nums[i] ?? 0; });
  } catch {}
  return out;
}

const card = readJson(path.join(MEM, 'memory-card.json'));
const records = Array.isArray(card?.records) ? card.records.length : 0;
const edges = readJson(path.join(STATE, 'library-edges.json'))?.count ?? 0;
const libLines = (() => { try { return fs.readFileSync(path.join(STATE, 'library.jsonl'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } })();

const memProcesses = await procMemAsync(['DeepSeek Harness']);
const snapshot = {
  at: new Date().toISOString(),
  time: Date.now(),
  processes: memProcesses,
  files: {
    memoryCard: sizeOf(path.join(MEM, 'memory-card.json')),
    memoryPrompt: sizeOf(path.join(MEM, 'memory-card-prompt-qq.md')),
    fullArchive: sizeOf(path.join(MEM, 'memory-card-full.jsonl')),
    library: sizeOf(path.join(STATE, 'library.jsonl')),
    libraryEdges: sizeOf(path.join(STATE, 'library-edges.json')),
    bridgeLog: sizeOf(path.join(STATE, 'bridge.log')),
    pluginLog: sizeOf(path.join(os.homedir(), '.dsh', 'surfcore', 'plugin.log')),
    nightKnifeLog: sizeOf(path.join(STATE, 'night-knife.log')),
  },
  counts: {
    records,
    libraryEntries: libLines,
    edges,
    quarantineFiles: countFiles(path.join(REPO, '_quarantine')),
    stateFiles: countFiles(STATE),
  },
};

const fmtKB = (n) => (n / 1024).toFixed(1) + ' KB';
const fmtMB = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';

console.log('=== 当前快照 ===');
console.log(`  进程内存: DeepSeek Harness = ${fmtMB(snapshot.processes['DeepSeek Harness'] ?? 0)}`);
console.log('  文件:');
for (const [k, v] of Object.entries(snapshot.files)) console.log(`    ${k.padEnd(14)} ${fmtKB(v)}`);
console.log('  数量:');
for (const [k, v] of Object.entries(snapshot.counts)) console.log(`    ${k.padEnd(16)} ${v}`);

if (argv.includes('--save')) {
  fs.writeFileSync(BASE, `${JSON.stringify(snapshot, null, 1)}\n`, 'utf8');
  console.log(`\n✅ 基线已保存：${BASE}`);
}

if (argv.includes('--compare')) {
  const base = readJson(BASE);
  if (!base) { console.log('\n⚠️ 没有基线，先跑 --save'); process.exit(1); }
  const hours = Math.max(0.01, (snapshot.time - base.time) / 3.6e6);
  console.log(`\n=== 与基线对比（间隔 ${hours.toFixed(2)} 小时）===`);
  let warn = 0;
  const rows = [];
  for (const [k, v] of Object.entries(snapshot.files)) {
    const delta = v - (base.files?.[k] ?? 0);
    const perHour = delta / hours;
    rows.push([k, delta, perHour]);
    // 超过 1 MB/小时 视为异常增长
    if (perHour > 1024 * 1024) warn += 1;
  }
  for (const [k, delta, perHour] of rows) {
    console.log(`  ${k.padEnd(14)} +${fmtKB(delta)}（${fmtKB(perHour)}/小时）${perHour > 1024 * 1024 ? '  ⚠️ 增长过快' : ''}`);
  }
  const memDelta = (snapshot.processes['DeepSeek Harness'] ?? 0) - (base.processes?.['DeepSeek Harness'] ?? 0);
  console.log(`  进程内存增长 ${fmtMB(memDelta)}（${fmtMB(memDelta / hours)}/小时）`);
  if (memDelta / hours > 100 * 1024 * 1024) { console.log('  ⚠️ 内存每小时增长超过 100MB，疑似泄漏'); warn += 1; }
  console.log(warn === 0 ? '\n✅ 增长正常' : `\n⚠️ ${warn} 项异常`);
}

if (argv.includes('--simulate')) {
  console.log('\n=== 模拟时间推移（纯函数，不写任何文件）===');
  const knife = await import(`file:///${path.join(REPO, 'memory-core', 'knife.js').replace(/\\/g, '/')}`);
  const all = card?.records ?? [];
  for (const days of [30, 90, 365]) {
    const now = Date.now() + days * 86_400_000;
    const dormant = knife.markDormant(all, { now });
    const replay = knife.pickReplay(all, { now });
    const dedupe = knife.dedupeRecords(all, { now });
    console.log(`  +${days} 天：会标 dormant ${dormant.length} 条 · 去重可删 ${dedupe.removeIds.length} 条 · 重放 ${replay.length} 条`);
  }
  console.log('  说明：dormant 只是标记不删除；重放数量有上限（5~10），不会随时间爆炸。');
}
