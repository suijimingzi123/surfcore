#!/usr/bin/env node
/**
 * 黑话书架：把 state/slang.json 导出成"每个黑话一个文件夹"的长期资料库。
 *
 * 目录：<记忆目录>\黑话\<黑话词>\
 *   ├─ 意思.md   完整详细的意思（含例子/来源/风险）
 *   └─ 用法.md   完整详细的使用场景与注意事项（含群里出现的原文）
 *   _index.json  精简索引：{词, 一句话意思, 场景, 次数} ← 提示词注入只读这个
 *
 * 为什么：注入只需要"词+大致意思+使用场景"，全文放书架按需查，省 token。
 * 零 token、纯本地；可重复跑（覆盖写）。
 *
 * 用法：node scripts/slang-bookshelf.mjs [--out "<记忆根>\黑话"] [--dry]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(ROOT, 'state', 'slang.json');
const DEFAULT_OUT = process.env.SLANG_BOOKSHELF_OUT || path.join(fs.existsSync('D:\\大肥鱼记忆') ? 'D:\\大肥鱼记忆' : path.join(os.homedir(), '大肥鱼记忆'), '黑话');

export function safeName(word) {
  return String(word ?? '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/** 取第一句（中英文句号/换行），再截断。 */
export function briefOf(text, max = 48) {
  const first = String(text ?? '').split(/[。！？\n]/).find((s) => s.trim()) ?? '';
  const s = first.trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function readStore(file = STORE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

export function buildIndex(entries) {
  const byWord = new Map();
  for (const e of entries) {
    const word = safeName(e?.content);
    if (!word || !e?.meaning) continue;
    const prev = byWord.get(word);
    if (!prev || Number(e.count ?? 0) > Number(prev.count ?? 0)) byWord.set(word, e);
  }
  return [...byWord.values()]
    .map((e) => ({
      word: safeName(e.content),
      brief: briefOf(e.meaning, 60),
      scene: briefOf(e.usage || e.example || '', 40),
      count: Number(e.count ?? 0) || 0,
      updatedAt: String(e.updatedAt ?? ''),
    }))
    .sort((a, b) => b.count - a.count);
}

export function exportBookshelf({ entries, out = DEFAULT_OUT, dry = false, log = console.log } = {}) {
  const list = entries ?? readStore();
  const index = buildIndex(list);
  if (!dry) fs.mkdirSync(out, { recursive: true });
  let written = 0;
  for (const item of index) {
    const dir = path.join(out, item.word);
    const e = list.find((x) => safeName(x.content) === item.word) ?? {};
    const meaning = [
      `# ${item.word}`,
      '',
      '## 意思',
      String(e.meaning ?? '').trim(),
      e.example ? `\n## 例子\n${String(e.example).trim()}` : '',
      e.risk ? `\n## 风险\n${String(e.risk).trim()}` : '',
      Array.isArray(e.sources) && e.sources.length ? `\n## 来源\n${e.sources.map((s) => `- ${s}`).join('\n')}` : '',
      `\n> 出现 ${item.count} 次 · 状态 ${e.status ?? '?'} · 更新 ${item.updatedAt || '?'}`,
    ].filter(Boolean).join('\n');
    const usage = [
      `# ${item.word} · 用法`,
      '',
      '## 使用场景',
      String(e.usage ?? '').trim() || '（暂无）',
      e.risk ? `\n## 注意事项\n${String(e.risk).trim()}` : '',
      Array.isArray(e.evidence) && e.evidence.length
        ? `\n## 群里出现过的原文\n${e.evidence.slice(0, 6).map((ev) => `- [${ev.sender ?? '?'}] ${String(ev.text ?? '').slice(0, 160)}`).join('\n')}`
        : '',
    ].filter(Boolean).join('\n');
    if (dry) { written += 1; continue; }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '意思.md'), `${meaning}\n`, 'utf8');
    fs.writeFileSync(path.join(dir, '用法.md'), `${usage}\n`, 'utf8');
    written += 1;
  }
  if (!dry) fs.writeFileSync(path.join(out, '_index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  log(`黑话书架：${written} 个词 → ${out}${dry ? '（dry-run）' : ''}`);
  return { index, written };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const out = at >= 0 && args[at + 1] ? args[at + 1] : DEFAULT_OUT;
  const dry = args.includes('--dry');
  exportBookshelf({ out, dry });
}
