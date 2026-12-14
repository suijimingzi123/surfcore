
function resolveMemoryDir() {
  const env = process.env.SURFCORE_MEMORY_DIR;
  if (env) return env;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [path.join(home, '大肥鱼记忆'), 'D:\\大肥鱼记忆'];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const MEMORY_DIR = resolveMemoryDir();
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
﻿import fs from 'node:fs';
import path from 'node:path';

import { renderLayeredPrompt } from '../src/memory-prompt-layered.js';

const HOME = process.env.USERPROFILE;
const CHAR_ROOT = path.join(HOME, '.dsh', 'surfcore', 'characters');
const NOTES = path.join(REPO_ROOT, "state/game-notes.jsonl");
const SUMMARIES = path.join(REPO_ROOT, "state/game-day-summaries.jsonl");
const GAME_DIR = path.join(MEMORY_DIR, '游戏');
const VLM = process.env.LOCAL_VLM_URL || 'http://127.0.0.1:8080/v1/chat/completions';

// 独立开关（开关面板「游戏卡」）：control.gameCard。
// ⚠️ 本文件被 src/mcp-snowluma-safe.js import（game_note 工具用），
// 所以**不能在模块顶层 process.exit**——那会把 MCP 一起带走。
// 开关只在「作为命令行脚本被计划任务调用」时生效（见文件末尾 isMain）。
const REPO_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
function gameCardSwitchOn() {
  try {
    const raw = fs.readFileSync(path.join(REPO_DIR, 'config.json'), 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw)?.control?.gameCard !== false;
  } catch { return true; }
}

const FORGET_DAYS = 60;      // 原始记录保留 60 天
const SUMMARY_DAYS = 30;     // 日结保留 30 天
const PROMPT_DAYS = 7;       // 摘要卡只看最近 7 天
const PROMPT_MAX = 800;

function charMemoryDir() {
  const chars = fs.readdirSync(CHAR_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('char-'));
  const dir = path.join(CHAR_ROOT, chars[0].name, 'memory');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const localDate = (iso) => {
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const g = (t) => parts.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  return out;
}

function readNotes(now = Date.now()) {
  return readJsonl(NOTES)
    .map((n) => ({ ...n, age: (now - Date.parse(n.at)) / 86400000 }))
    .filter((n) => Number.isFinite(n.age) && n.age <= FORGET_DAYS);
}

function readSummaries(now = Date.now()) {
  return readJsonl(SUMMARIES)
    .filter((s) => (now - Date.parse(`${s.date}T12:00:00+08:00`)) / 86400000 <= SUMMARY_DAYS)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** 用本地模型把某天的零散笔记压成 2~5 条小结；失败就用原文兜底。 */
async function summarizeDay(date, notes) {
  const list = notes.map((n) => `- ${n.text}`).join('\n');
  if (notes.length <= 2) return notes.map((n) => n.text);
  const prompt = [
    `下面是 ${date} 玩《明日方舟》时记下的笔记。请合并成 2~5 条小结，每条一句话：`,
    '- 只写有信息量的（怎么打、什么好用、输在哪、下次注意什么）',
    '- 去掉重复和流水账；不要编造',
    '- 直接输出条目，每行一条，以「- 」开头',
    '',
    list,
  ].join('\n');
  try {
    const r = await fetch(VLM, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'qwen', messages: [{ role: 'user', content: prompt }], max_tokens: 300, temperature: 0.2, stream: false }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const text = String(j.choices?.[0]?.message?.content ?? '').trim();
    const bullets = text.split('\n').map((l) => l.replace(/^[-*•\d.、\s]+/, '').trim()).filter(Boolean).slice(0, 5);
    if (bullets.length) return bullets;
  } catch {}
  // 兜底：直接取当天笔记（最多 5 条）
  return notes.map((n) => n.text).slice(-5);
}

/** 把还没总结过的日子补上日结（默认只补最近 3 天）。 */
export async function summarizePending({ days = 3, now = Date.now() } = {}) {
  const notes = readNotes(now);
  const done = new Set(readSummaries(now).map((s) => s.date));
  const byDate = new Map();
  for (const n of notes) {
    const d = localDate(n.at);
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(n);
  }
  const dates = [...byDate.keys()].sort().slice(-days).filter((d) => !done.has(d));
  const added = [];
  for (const d of dates) {
    const bullets = await summarizeDay(d, byDate.get(d));
    const game = byDate.get(d).find((n) => n.game)?.game ?? '明日方舟';
    fs.appendFileSync(SUMMARIES, `${JSON.stringify({ date: d, game, bullets })}\n`, 'utf8');
    added.push({ date: d, bullets });
  }
  return added;
}

export function rebuildGameCard(now = Date.now()) {
  const dir = charMemoryDir();
  const notes = readNotes(now);
  const summaries = readSummaries(now);
  const games = fs.existsSync(GAME_DIR) ? fs.readdirSync(GAME_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];

  const full = ['# 游戏记忆卡', '', `> 游戏：${games.join('、') || '（暂无）'}｜原始记录 ${notes.length} 条｜日结 ${summaries.length} 条｜更新 ${new Date(now).toLocaleString('zh-CN')}`, ''];
  full.push('## 每日小结');
  if (summaries.length) {
    for (const s of summaries.slice(-SUMMARY_DAYS)) {
      full.push(`### ${s.date}`);
      for (const b of s.bullets) full.push(`- ${b}`);
      full.push('');
    }
  } else {
    full.push('- （还没有日结，等 04:05 自动整理）', '');
  }
  full.push('## 原始记录（最近 60 天）');
  for (const n of notes.slice(-200)) full.push(`- [${String(n.at).slice(0, 10)}] ${n.text}`);
  fs.writeFileSync(path.join(dir, 'memory-card-game.md'), `${full.join('\n')}\n`, 'utf8');

  // 注入块（2026-12-12 改成分层）：索引 + 命中 + 近期，和记忆卡同一套框架。
  // 以前是"最近 3 天日结、每条截 80 字"，既没有索引也不会按场景命中。
  let skillSeeds = [];
  try {
    const seedsFile = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'state', 'skills.json');
    skillSeeds = JSON.parse(fs.readFileSync(seedsFile, 'utf8'));
  } catch {}
  // 把游戏笔记当成 recent 记录喂进去（hits 用笔记时间，便于按新鲜度排序）
  const gameRecords = notes.slice(-120).map((n, i) => ({
    id: `gamenote_${i}`,
    layer: 'recent',
    d: null,
    pinned: false,
    title: '',
    text: String(n.text ?? ''),
    tags: ['方舟', String(n.game ?? '')],
    hits: [String(n.at ?? '')],
    createdAt: String(n.at ?? ''),
    lastSeenAt: String(n.at ?? ''),
  }));
  const layered = renderLayeredPrompt(
    { records: gameRecords },
    { scene: 'game', context: '明日方舟 部署 干员 关卡 敌人 绿格', now, skills: skillSeeds },
  );
  const header = `【游戏记忆】在玩：${games.join('、') || '暂无'}\n（按"索引 + 命中 + 近期"给；要查全部笔记用 game_note 的来源文件或问主人）\n\n`;
  let text = `${header}${layered.text}`.trim();
  if (text.length > PROMPT_MAX) text = `${text.slice(0, PROMPT_MAX - 1)}…`;
  fs.writeFileSync(path.join(dir, 'memory-card-game-prompt.md'), `${text}\n`, 'utf8');
  return { ok: true, games, notes: notes.length, summaries: summaries.length, promptChars: text.length, dir };
}

export function appendGameNote(text, { game = '明日方舟', at = new Date().toISOString() } = {}) {
  fs.mkdirSync(path.dirname(NOTES), { recursive: true });
  fs.appendFileSync(NOTES, `${JSON.stringify({ at, game, text: String(text).slice(0, 500) })}\n`, 'utf8');
  return rebuildGameCard();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('game-card.mjs');
if (isMain) {
  if (!gameCardSwitchOn()) {
    console.log('游戏卡开关已关（control.gameCard=false），本次跳过');
    process.exit(0);
  }
  const added = await summarizePending({ days: 3 });
  const r = rebuildGameCard();
  console.log(`游戏卡：新增日结 ${added.length} 条｜原始 ${r.notes} 条｜日结 ${r.summaries} 条｜摘要 ${r.promptChars} 字`);
}

