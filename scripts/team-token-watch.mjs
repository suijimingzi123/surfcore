// SPDX-License-Identifier: MIT
// team-token-watch.mjs —— 团队协作/所有 DSH 会话的 token 用量（2026-12-16）
// 官方 Agent Teams 是实验性插件（默认关、额外 token）；每条 assistant/message 自带 usage。
// 数据源：~/.dsh/sessions/<项目>/<session>/session.v4.jsonl.zstd（无需联网，Node≥22.5 解 zstd）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh', 'sessions');
const days = Number((process.argv.find((a) => a.startsWith('--days=')) || '').split('=')[1] || 1) || 1;
const since = Date.now() - days * 86_400_000;

const files = [];
(function walk(d, depth) {
  if (depth > 5) return;
  let list = [];
  try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, depth + 1);
    else if (e.name === 'session.v4.jsonl.zstd') files.push(p);
  }
})(root, 0);

const rows = [];
for (const f of files) {
  let st;
  try { st = fs.statSync(f); } catch { continue; }
  if (st.mtimeMs < since) continue;
  let txt;
  try { txt = zlib.zstdDecompressSync(fs.readFileSync(f)).toString('utf8'); } catch { continue; }
  let total = 0; let cache = 0; let calls = 0; let model = '';
  for (const l of txt.split('\n')) {
    if (!l.includes('"assistant/message"')) continue;
    try {
      const j = JSON.parse(l);
      const u = j?.data?.usage;
      if (u) {
        // 计费口径同 token-watch：input(未命中) + output + cacheWrite；cacheRead 单列（很便宜但量巨大）
        total += Number(u.inputTokens || 0) + Number(u.outputTokens || 0) + Number(u.cacheWriteTokens || 0);
        cache += Number(u.cacheReadTokens || 0);
        calls += 1;
      }
      const m = j?.data?.usage?.model || j?.data?.header?.config?.model;
      if (m && !model) model = m;
    } catch {}
  }
  if (calls) rows.push({ file: f, id: path.basename(path.dirname(f)).slice(0, 12), total, cache, calls, model, mtime: st.mtimeMs });
}
rows.sort((a, b) => b.total - a.total);
const grand = rows.reduce((s, r) => s + r.total, 0);
const grandCache = rows.reduce((s, r) => s + r.cache, 0);
console.log('最近 ' + days + ' 天有 usage 的会话：' + rows.length + ' 个，计费口径 ' + grand.toLocaleString() + ' tokens（cacheRead 另有 ' + grandCache.toLocaleString() + '，很便宜）');
for (const r of rows.slice(0, 12)) {
  console.log('  ' + String(r.total).padStart(10) + '  ' + String(r.cache).padStart(11) + ' cache  ' + String(r.calls).padStart(4) + ' 次  ' + r.id + '  ' + (r.model || '') + '  ' + new Date(r.mtime).toLocaleString());
}
if (!rows.length) console.log('（没找到带 usage 的会话）');
