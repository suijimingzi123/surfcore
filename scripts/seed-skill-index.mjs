/**
 * seed-skill-index.mjs —— 从「工具清单 + 真实调用记录」生成能力索引与偏好基线
 * （2026-12-12，P2 种子；纯代码，不调模型）
 *
 * 为什么需要它：
 *   1. 肥鱼不是新生儿，她会什么**已经写在工具清单里**（99 个工具），不需要从零"长"。
 *   2. 但"熟练"要有方向 → 方向来自**偏好**；偏好不该靠人拍权重，
 *      而应该看**她实际用了什么**（`state/tool-calls.jsonl` 是真实行为，不是问卷）。
 *
 * 输出：`state/skill-index.json`
 *   {
 *     capabilities: [{ key, label, tools:[…], calls:N, lastUsed }],   // 索引 + 暴露量（不是偏好）
 *     totalCalls, generatedAt
 *   }
 *
 * 用法：node scripts/seed-skill-index.mjs [--days 30]
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const STATE = path.join(REPO, 'state');
const INVENTORY = path.join(STATE, 'tool-inventory.json');
const CALLS = path.join(STATE, 'tool-calls.jsonl');
const OUT = path.join(STATE, 'skill-index.json');

const args = process.argv.slice(2);
const daysIdx = args.indexOf('--days');
const DAYS = daysIdx >= 0 ? Math.max(1, Number(args[daysIdx + 1]) || 30) : 30;

/** 能力域定义：key → { label, matchers }。顺序即索引展示顺序。 */
const CAPABILITIES = [
  { key: 'game', label: '打方舟', match: (n) => /^(game_|click_|launch_app|close_app|mouse_control|screen_)/.test(n) },
  { key: 'chat', label: '聊天记事', match: (n) => /^qq_/.test(n) },
  { key: 'files', label: '查文件资料', match: (n) => /^(files_|workspace_|web_)/.test(n) },
  { key: 'video', label: '看视频', match: (n) => /^video_/.test(n) },
  { key: 'story', label: '查剧情', match: (n) => /^story_/.test(n) },
];
const OTHER = { key: 'other', label: '其它' };

function loadInventory() {
  if (!fs.existsSync(INVENTORY)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(INVENTORY, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch { return []; }
}

/** 读调用记录：兼容 double-encoded args；只统计近 N 天。 */
function loadCalls() {
  if (!fs.existsSync(CALLS)) return [];
  const since = Date.now() - DAYS * 86_400_000;
  const out = [];
  const lines = fs.readFileSync(CALLS, 'utf8').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.type !== 'call' || !o.tool) continue;
    const t = Date.parse(o.time ?? '');
    if (Number.isFinite(t) && t < since) continue;
    out.push({ name: String(o.tool).replace(/^mcp__[a-z-]+__/, ''), at: Number.isFinite(t) ? t : 0 });
  }
  return out;
}

const inventory = loadInventory();
const calls = loadCalls();

const buckets = new Map();
for (const cap of [...CAPABILITIES, OTHER]) {
  buckets.set(cap.key, { ...cap, tools: [], calls: 0, lastUsed: 0 });
}

for (const tool of inventory) {
  const name = String(tool?.name ?? '');
  if (!name) continue;
  const cap = CAPABILITIES.find((c) => c.match(name)) ?? OTHER;
  buckets.get(cap.key).tools.push(name);
}
for (const call of calls) {
  const cap = CAPABILITIES.find((c) => c.match(call.name)) ?? OTHER;
  const b = buckets.get(cap.key);
  b.calls += 1;
  if (call.at > b.lastUsed) b.lastUsed = call.at;
}

const capabilities = [...buckets.values()]
  .map((b) => ({
    key: b.key,
    label: b.label,
    tools: b.tools.sort(),
    toolCount: b.tools.length,
    calls: b.calls,
    lastUsed: b.lastUsed ? new Date(b.lastUsed).toISOString() : '',
  }))
  .sort((a, b) => b.calls - a.calls || b.toolCount - a.toolCount);
// 注意：calls 是"用了几次" = 暴露量。它受任务必要性、机会、约束影响，不能直接当"喜欢"。
// 偏好要用多信号推（见设计文档 §13：发起者/必要性/自发回归/探索/情绪/代价）。

const result = {
  generatedAt: new Date().toISOString(),
  windowDays: DAYS,
  totalTools: inventory.length,
  totalCalls: calls.length,
  capabilities,
};

fs.mkdirSync(STATE, { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(result, null, 1)}\n`, 'utf8');

// ── 控制台摘要 ──
console.log(`工具 ${result.totalTools} 个 · 近 ${DAYS} 天调用 ${result.totalCalls} 次`);
console.log('能力域（按调用次数 = 暴露量，不等于偏好，见设计文档 §13）：');
for (const c of capabilities) {
  const last = c.lastUsed ? c.lastUsed.slice(0, 10) : '—';
  console.log(`  ${String(c.calls).padStart(5)} 次  ${c.label.padEnd(6)}  ${String(c.toolCount).padStart(2)} 个工具  最后使用 ${last}`);
}
const indexLine = capabilities.filter((c) => c.toolCount > 0).map((c) => c.label).join(' / ');
console.log(`\n索引行草案（${indexLine.length} 字）：${indexLine}`);
console.log(`\n已写入 ${OUT}`);

