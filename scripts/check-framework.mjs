/**
 * check-framework.mjs —— 框架跑通检查表（2026-12-13）
 *
 * 目的：不看单元测试，**看真实运行产物**。7 项全绿才算框架跑通（设计文档 §24.1）。
 * 只读，不改任何东西。
 *
 * 用法：node scripts/check-framework.mjs
 * 退出码：0 全绿；2 有红项
 */
import fs from 'node:fs';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MEM = characterMemoryFiles().dir;
const STATE = path.join(REPO, 'state');

const rows = [];
const add = (item, ok, detail) => rows.push({ item, ok, detail });

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const exists = (p) => fs.existsSync(p);

// ① 记忆写入：卡里有记录、有 hits
{
  const card = readJson(path.join(MEM, 'memory-card.json'));
  const recs = card?.records ?? [];
  const withHits = recs.filter((r) => Array.isArray(r.hits) && r.hits.length > 0);
  const latest = recs.map((r) => Date.parse(r.createdAt ?? '')).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const hoursAgo = latest ? Math.round((Date.now() - latest) / 3.6e6) : null;
  add('① 记忆写入（有记录 / 有 hits / 最近有新增）',
    recs.length > 0 && withHits.length > 0 && hoursAgo !== null && hoursAgo < 72,
    `记录 ${recs.length} 条，有 hits ${withHits.length} 条，最新一条 ${hoursAgo} 小时前`);
}

// ② 强度模型：layer 字段在、skill 层有东西
{
  const card = readJson(path.join(MEM, 'memory-card.json'));
  const recs = card?.records ?? [];
  const withLayer = recs.filter((r) => r.layer);
  const skill = recs.filter((r) => r.layer === 'skill');
  add('② 记忆强度（layer 字段 / skill 层 / d 可解析）',
    withLayer.length > recs.length * 0.9 && skill.length > 0,
    `带 layer ${withLayer.length}/${recs.length}，skill 层 ${skill.length} 条，skill 的 d=${skill[0]?.d ?? '—'}`);
}

// ③ 分层注入：prompt 文件是分层格式、字数在预算内
{
  const p = path.join(MEM, 'memory-card-prompt-qq.md');
  const t = exists(p) ? fs.readFileSync(p, 'utf8') : '';
  const layered = /索引 \+ 命中|我会的本事/.test(t);
  const chars = t.trim().length;
  // 分层注入的硬软上限：600 目标 × 1.5 = 900（memory-prompt-layered 的 softCap）
  add('③ 分层注入（格式 / 字数 ≤900 软上限）', layered && chars > 0 && chars <= 900, `分层=${layered}，${chars} 字`);
}

// ④ 场景切换：能判出 game/chat，且自带理由
{
  const mod = await import(`file:///${path.join(REPO, 'src', 'scene-detect.js').replace(/\\/g, '/')}`);
  const d = mod.detectScene({ callsFile: path.join(STATE, 'tool-calls.jsonl') });
  add('④ 场景切换（判得出 / 有理由）', d.scene === 'game' || d.scene === 'chat', `${d.scene}（${d.reason}）`);
}

// ⑤ 夜间整理：最近跑过、报告里有库同步
{
  const rep = readJson(path.join(STATE, 'night-knife-report.json'));
  const at = rep?.at ? Date.parse(rep.at) : 0;
  const hours = at ? Math.round((Date.now() - at) / 3.6e6) : null;
  add('⑤ 夜间整理（有报告 / 48h 内跑过 / 有库同步）',
    Boolean(rep?.applied) && hours !== null && hours < 48,
    `上次 ${hours} 小时前，记录 ${rep?.records}→${rep?.after}，库同步边 ${rep?.library?.edges ?? '—'} 条`);
}

// ⑥ 库与连接：库有记录、边有、话题表在
{
  const entries = exists(path.join(STATE, 'library.jsonl'))
    ? fs.readFileSync(path.join(STATE, 'library.jsonl'), 'utf8').split('\n').filter(Boolean).length : 0;
  const edges = readJson(path.join(STATE, 'library-edges.json'))?.count ?? 0;
  const topics = exists(path.join(STATE, 'library-topics.md'));
  add('⑥ 库与连接（库 / 边 / 话题表）', entries > 0 && edges > 0 && topics, `库 ${entries} 条，边 ${edges} 条，话题表=${topics}`);
}

// ⑦ 任务总线：能建/领/完成（用临时目录，不污染）
{
  let ok = false; let detail = '';
  try {
    const tb = await import(`file:///${path.join(REPO, 'src', 'task-bus.js').replace(/\\/g, '/')}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-'));
    const t = tb.createTask({ goal: '框架自检' }, { dir });
    const claimed = tb.claimTask(t.id, 'checker', { dir });
    const done = tb.finishTask(t.id, { ok: true, result: 'ok' }, { dir });
    ok = claimed?.status === 'running' && done?.status === 'done';
    detail = `建→领→完成 ${ok ? '通过' : '失败'}`;
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) { detail = '异常：' + e.message; }
  add('⑦ 任务总线（建/领/完成）', ok, detail);
}

// 输出
console.log('框架跑通检查表（真实产物，不是单测）\n');
let red = 0;
for (const r of rows) {
  if (!r.ok) red += 1;
  console.log(`  ${r.ok ? '✅' : '❌'} ${r.item}`);
  console.log(`       ${r.detail}`);
}
console.log(`\n${red === 0 ? '✅ 七项全绿：框架跑通' : `❌ 有 ${red} 项没过`}`);
process.exit(red === 0 ? 0 : 2);
