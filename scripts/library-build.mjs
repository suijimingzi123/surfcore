/**
 * library-build.mjs —— 把已有记忆灌进大库，算边，看"兴趣"长什么样（2026-12-13）
 *
 * 数据来源（只读真实文件，不改它们）：
 *   · 记忆卡 memory-card.json 的 records
 *   · 游戏笔记 state/game-notes.jsonl
 *   · 轻量记忆 state/social-v2.json 的 conversations[*].recentMessages（最近那点）
 *
 * 写入：state/library.jsonl（append-only，按来源 id 去重，重复跑不会灌两份）
 * 产物：state/library-edges.json + 控制台报告（ hubs / 一次两跳游走 ）
 *
 * 零 token，纯计算。
 * 用法：node scripts/library-build.mjs [--lane game] [--limit 3000]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as lib from '../src/library.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MEM = path.join(os.homedir(), '.dsh', 'surfcore', 'characters', 'char-mvtlbkwp', 'memory', 'memory-card.json');
const GAME_NOTES = path.join(REPO, 'state', 'game-notes.jsonl');
const SOCIAL = path.join(REPO, 'state', 'social-v2.json');
const LIMIT = Number(process.argv.includes('--limit') ? process.argv[process.argv.indexOf('--limit') + 1] : 3000) || 3000;

const outDir = path.join(REPO, 'state');
const existing = new Set(lib.readEntries({ dir: outDir }).map((e) => e.id));
let added = 0;

const push = (entry) => {
  if (!entry.id || existing.has(entry.id)) return false;
  lib.appendEntry(entry, { dir: outDir });
  existing.add(entry.id);
  added += 1;
  return true;
};

// ① 记忆卡
let cardCount = 0;
if (fs.existsSync(MEM)) {
  try {
    const card = JSON.parse(fs.readFileSync(MEM, 'utf8'));
    for (const r of (card.records ?? []).slice(-LIMIT)) {
      const text = String(r?.text ?? '').trim();
      if (text.length < 6) continue;
      cardCount += 1;
      push({
        id: `card_${r.id}`,
        at: r.lastSeenAt || r.createdAt || new Date().toISOString(),
        lane: r.layer === 'skill' ? 'skill' : (r.platform === 'bili' ? 'bili' : 'qq'),
        text,
        tags: Array.isArray(r.tags) ? r.tags : [],
        refs: [],
      });
    }
  } catch (e) { console.log('记忆卡读取失败: ' + e.message); }
}

// ② 游戏笔记
let noteCount = 0;
if (fs.existsSync(GAME_NOTES)) {
  for (const line of fs.readFileSync(GAME_NOTES, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let n; try { n = JSON.parse(line); } catch { continue; }
    const text = String(n?.text ?? '').trim();
    if (text.length < 6) continue;
    noteCount += 1;
    push({
      id: `note_${Buffer.from(`${n.at}|${text}`).toString('base64').slice(0, 24)}`,
      at: n.at || new Date().toISOString(),
      lane: 'game',
      text,
      tags: ['方舟'],
      refs: [],
    });
  }
}

// ③ 最近聊天（只取每会话最后 40 条，避免灌爆）
let chatCount = 0;
if (fs.existsSync(SOCIAL)) {
  try {
    const social = JSON.parse(fs.readFileSync(SOCIAL, 'utf8'));
    for (const [key, st] of Object.entries(social.conversations ?? {})) {
      for (const m of (st.recentMessages ?? []).slice(-40)) {
        const text = String(m?.text ?? '').trim();
        if (text.length < 8) continue;
        chatCount += 1;
        push({
          id: `msg_${key}_${m.messageId ?? m.seq ?? ''}_${(text.length)}_${Buffer.from(text.slice(0, 20)).toString('base64').slice(0, 12)}`,
          at: new Date(Number(m.time) || Date.now()).toISOString(),
          lane: key.startsWith('group:') ? 'qq-group' : 'qq',
          text,
          tags: [],
          refs: [],
        });
      }
    }
  } catch (e) { console.log('聊天记录读取失败: ' + e.message); }
}

console.log(`灌入: 记忆卡 ${cardCount} 条 / 游戏笔记 ${noteCount} 条 / 聊天 ${chatCount} 条 → 新增 ${added} 条（已存在的跳过）`);
const records = lib.readEntries({ dir: outDir });
console.log(`库里共 ${records.length} 条`);

// 算边
// 2026-12-13：改用**显式标签**建边（refs / tags / 同来源相邻），不再从文本猜关键词。
const edges = lib.buildLabelEdges(records, { windowMs: 5 * 60_000, minWeight: 1.2, maxPerNode: 8 });
const file = lib.saveEdges(edges, { dir: outDir });
console.log(`边: ${edges.length} 条 → ${file}`);

// 兴趣：按显式 tag 排行
const topics = lib.tagHubs(edges, records, { topN: 12 });
console.log('\n=== 她对什么感兴趣（话题级，按连接权重）===');
for (const x of topics) console.log(`  ${String(x.score).padStart(6)}  ${x.topic}  （牵涉 ${x.records} 条记录）`);

const top = lib.hubs(edges, records, { topN: 5, crossOnly: false });
console.log('\n=== 连接最多的几条记录（作为游走起点）===');
for (const h of top) console.log(`  ${String(h.score).padStart(6)}  [${h.lane}] ${h.text}`);

// 一次两跳游走示范：从最强的 hub 出发
if (top.length) {
  const start = top[0].id;
  const ids = lib.walk(edges, start, { hops: 2, limit: 6 });
  const byId = new Map(records.map((r) => [r.id, r]));
  console.log(`\n=== 从"${byId.get(start)?.text.slice(0, 24)}…"走两跳 ===`);
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    console.log(`  - [${r.lane}] ${String(r.text).replace(/\s+/g, ' ').slice(0, 70)}`);
  }
}
