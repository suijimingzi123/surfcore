/**
 * prune-social-memory.mjs —— 清理轻量记忆里的过期话题（2026-12-12）
 *
 * 为什么需要单独脚本：桥接把 state 存在内存里，直接改文件会被它覆盖；
 * 而 `/api/socialV2/memory-remove` 这次返回 ok 但没落盘。
 * 所以流程是：**停桥接 → 改文件 → 起桥接**（由调用方负责停/起）。
 *
 * 用法：node scripts/prune-social-memory.mjs [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FILE = path.join(REPO, 'state', 'social-v2.json');
const TOPIC_TTL_MS = 24 * 3_600_000;
const dry = process.argv.includes('--dry');

if (!fs.existsSync(FILE)) { console.error('找不到 ' + FILE); process.exit(1); }
const before = fs.readFileSync(FILE, 'utf8');
const data = JSON.parse(before);
const now = Date.now();
const report = [];

for (const [key, conv] of Object.entries(data.conversations ?? {})) {
  const topics = Array.isArray(conv.activeTopics) ? conv.activeTopics : null;
  if (!topics) continue;
  const keep = [];
  for (const t of topics) {
    const at = Number(t?.lastMentionAt);
    const stale = !Number.isFinite(at) || at <= 0 || now - at >= TOPIC_TTL_MS;
    if (stale) report.push({ key, kind: 'activeTopic', text: String(t?.text ?? '').slice(0, 60), ageHours: Number.isFinite(at) ? Math.round((now - at) / 3_600_000) : null });
    else keep.push(t);
  }
  conv.activeTopics = keep;

  const thoughts = Array.isArray(conv.pendingThoughts) ? conv.pendingThoughts : null;
  if (thoughts) {
    conv.pendingThoughts = thoughts.filter((t) => {
      if (!t) return false;
      if (t.expiresAt) return now < Number(t.expiresAt);
      const at = Number(t.createdAt ?? t.at ?? 0);
      return Number.isFinite(at) && at > 0 && now - at < 2 * 3_600_000;
    });
  }
}

if (!report.length) {
  console.log('没有过期条目需要清理');
  process.exit(0);
}
console.log('将清理 ' + report.length + ' 条：');
for (const r of report) console.log(`  [${r.key}] ${r.kind} ${r.ageHours === null ? '(无时间戳)' : r.ageHours + ' 小时前'}：${r.text}`);

if (dry) { console.log('--dry：未写入'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(FILE, `${FILE}.bak-prune-${stamp}`);
fs.writeFileSync(FILE, `${JSON.stringify(data, null, 1)}\n`, 'utf8');
console.log(`已写入（备份 ${path.basename(FILE)}.bak-prune-${stamp}）`);
