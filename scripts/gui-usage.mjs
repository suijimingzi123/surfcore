import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { priceUsage } from '../src/model-prices.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const ROOT = path.join(process.env.USERPROFILE, '.dsh', 'sessions');
const CACHE = path.join(path.join(REPO_ROOT, "state"), 'gui-usage-cache.json');
const OUT = path.join(path.join(REPO_ROOT, "state"), 'gui-usage-daily.json');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.zstd')) out.push(p);
  }
  return out;
}

const localDate = (ms) => {
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const g = (t) => parts.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}

const files = walk(ROOT);
const daily = {};
let scanned = 0;

for (const f of files) {
  let st;
  try { st = fs.statSync(f); } catch { continue; }
  const key = f;
  const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
  let entry = cache[key];
  if (!entry || entry.sig !== sig) {
    // 解析该会话文件
    let project = path.basename(path.dirname(path.dirname(f)));
    let model = 'deepseek-flash';
    const recs = [];
    try {
      const text = zlib.zstdDecompressSync(fs.readFileSync(f)).toString('utf8');
      for (const line of text.split('\n')) {
        if (!line.includes('"usage"')) continue;
        let j;
        try { j = JSON.parse(line); } catch { continue; }
        const u = j?.data?.usage;
        if (!u || typeof u !== 'object') continue;
        if (j.type === 'request/header') {
          const m = j?.data?.header?.config?.model;
          if (m) model = m;
          continue;
        }
        recs.push({ t: j.time, model, inputTokens: u.inputTokens || 0, outputTokens: u.outputTokens || 0, cacheReadTokens: u.cacheReadTokens || 0, cacheWriteTokens: u.cacheWriteTokens || 0 });
      }
    } catch {
      entry = { sig, error: true, recs: [] };
      cache[key] = entry;
      continue;
    }
    entry = { sig, project, recs };
    cache[key] = entry;
  }
  scanned++;
  for (const r of entry.recs || []) {
    const d = localDate(r.t);
    daily[d] = daily[d] ?? { tokens: 0, cost: 0, steps: 0, byProject: {}, byModel: {} };
    const b = { cacheMiss: r.inputTokens, cacheHit: r.cacheReadTokens, cacheWrite: r.cacheWriteTokens, output: r.outputTokens, reasoning: 0 };
    const cost = priceUsage(b, { model: r.model, at: r.t }).cost.total;
    const tokens = b.cacheMiss + b.cacheHit + b.cacheWrite + b.output;
    daily[d].tokens += tokens;
    daily[d].cost += cost;
    daily[d].steps += 1;
    const p = entry.project || '?';
    daily[d].byProject[p] = daily[d].byProject[p] ?? { tokens: 0, cost: 0, steps: 0 };
    daily[d].byProject[p].tokens += tokens;
    daily[d].byProject[p].cost += cost;
    daily[d].byProject[p].steps += 1;
    const m = r.model || '?';
    daily[d].byModel[m] = daily[d].byModel[m] ?? { tokens: 0, cost: 0 };
    daily[d].byModel[m].tokens += tokens;
    daily[d].byModel[m].cost += cost;
  }
}

fs.writeFileSync(CACHE, JSON.stringify(cache), 'utf8');
const dates = Object.keys(daily).sort();
const out = { generatedAt: Date.now(), files: files.length, scanned, daily };
fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`, 'utf8');

console.log('会话文件:', files.length, '本次解析:', scanned);
for (const d of dates.slice(-8)) {
  const v = daily[d];
  console.log(d, '¥' + v.cost.toFixed(2), Math.round(v.tokens / 1e6) + 'M', v.steps + '步');
}
