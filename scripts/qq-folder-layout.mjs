#!/usr/bin/env node
/**
 * qq-folder-layout.mjs —— 把 QQ 记忆整理成主人要的样子（2026-11-22 定稿）。
 *
 *   <记忆目录>\QQ\
 *       2026-11-22\
 *           原文.md       ← 本脚本生成（来自 QQ\_原文\<日期>.jsonl）
 *           总结.md       ← daily-memory-summary.mjs 直接写这里
 *           记忆条目.md   ← tools/memory-export.mjs 直接写这里
 *       _原文\            ← related-archive.mjs 写的原始 jsonl（机器读，权重脚本也读它）
 *       _旧版\            ← 老格式的散装导出，只留档
 *
 * 为什么要有这一步：原文的主存储是 jsonl（机器友好），而检索和人都要 md，
 * 所以每天把 jsonl 渲染成 `原文.md`，和 总结.md / 记忆条目.md 放在同一个日期文件夹里。
 *
 * 用法：
 *   node scripts/qq-folder-layout.mjs            # 整理
 *   node scripts/qq-folder-layout.mjs --dry      # 只看不写
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DRY = process.argv.includes('--dry');
const ROOT = process.env.SURFCORE_MEMORY_ROOT || (fs.existsSync('D:\\大肥鱼记忆') ? 'D:\\大肥鱼记忆' : path.join(os.homedir(), '大肥鱼记忆'));
const QQ = path.join(ROOT, 'QQ');
const RAW_DIR = path.join(QQ, '_原文');
const OLD = path.join(QQ, '_旧版');

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => {
  const d = new Date(Number(ts));
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function readJsonl(file) {
  const out = [];
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  return out;
}

function write(file, text) {
  if (DRY) { console.log(`[dry] 写 ${file}（${text.length} 字符）`); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function rawMd(date, records) {
  const sorted = [...records].sort((a, b) => Number(a.t) - Number(b.t));
  const lines = [
    `# ${date} · QQ 原文`,
    '',
    `> 共 ${sorted.length} 条（和她有关的消息）｜更新于 ${new Date().toLocaleString('zh-CN')}`,
    '',
  ];
  for (const r of sorted) {
    const who = r.self === true ? '肥鱼' : (r.owner === true ? '主人' : String(r.who || '群友'));
    const place = String(r.key || '').startsWith('private:') ? '私聊' : '群聊';
    const text = String(r.text ?? '').replace(/\r/g, '').trim();
    if (!text) continue;
    lines.push(`## ${hhmm(r.t)} ${who} · ${place}`);
    lines.push(text);
    lines.push('');
  }
  return lines.join('\n');
}

let names = [];
try { names = fs.readdirSync(RAW_DIR); } catch { console.log(`没有 ${RAW_DIR}，先跑 related-archive`); process.exit(0); }

const dates = names
  .filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n))
  .map((n) => n.slice(0, 10))
  .sort();

if (!DRY) fs.mkdirSync(OLD, { recursive: true });
let made = 0;
for (const date of dates) {
  const dir = path.join(QQ, date);
  if (!DRY) fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, '原文.md'), rawMd(date, readJsonl(path.join(RAW_DIR, `${date}.jsonl`))));
  made += 1;
}

// 老格式的散装文件（raw-*.md / related-*.md）挪进 _旧版，别和日期文件夹混着
let moved = 0;
for (const f of fs.readdirSync(QQ, { withFileTypes: true })) {
  if (!f.isFile()) continue;
  if (!/^(raw|related)-\d{4}-\d{2}-\d{2}\.md$/.test(f.name)) continue;
  if (DRY) { console.log(`[dry] 挪走 ${f.name}`); continue; }
  const dest = path.join(OLD, f.name);
  if (fs.existsSync(dest)) fs.unlinkSync(path.join(QQ, f.name));
  else fs.renameSync(path.join(QQ, f.name), dest);
  moved += 1;
}

// 缺哪些天的总结 → 落一份清单，她自己有空补（不强制、不推送、不评价）
try {
  const missing = dates.filter((d) => !fs.existsSync(path.join(QQ, d, '总结.md')));
  const total = dates.length;
  const lines = [
    '# 待补总结',
    '',
    `> 最近 ${total} 天里有 ${missing.length} 天还没写总结。**不强制**，有空补；不补也行——原文都在同一天的 原文.md 里。`,
    `> 最近更新：${new Date().toLocaleString('zh-CN')}`,
    '',
    ...missing.slice(-60).map((d) => `- ${d}`),
  ];
  write(path.join(QQ, '_待补总结.md'), `${lines.join('\n')}\n`);
} catch {}

console.log(`${DRY ? '[dry] ' : ''}原文.md 生成 ${made} 天，挪走旧文件 ${moved} 个 → ${QQ}`);
