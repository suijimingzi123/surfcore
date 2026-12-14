import fs from 'node:fs';
import path from 'node:path';

import { workerGrab } from '../src/worker-client.js';

/**
 * burst-capture.mjs —— 高频连拍（抓一闪而过的红线这种瞬时视觉）。
 *
 * 用法：node scripts/burst-capture.mjs [帧数=20] [间隔ms=150] [输出目录]
 * 输出：目录里 burst-000.png ... + 一份 meta.json（每帧的时间戳、窗口矩形）
 */

const count = Math.max(1, Number(process.argv[2] ?? 20));
const gapMs = Math.max(30, Number(process.argv[3] ?? 150));
const outDir = process.argv[4] ?? 'state/frames/burst';

fs.mkdirSync(outDir, { recursive: true });
// 清掉上一次的
for (const f of fs.readdirSync(outDir)) {
  if (f.startsWith('burst-') || f === 'meta.json') {
    try { fs.unlinkSync(path.join(outDir, f)); } catch {}
  }
}

const meta = [];
const t0 = Date.now();
for (let i = 0; i < count; i++) {
  const target = path.join(outDir, `burst-${String(i).padStart(3, '0')}.png`);
  const g = await workerGrab(target);
  if (!g) {
    console.error(`第 ${i + 1} 帧抓取失败`);
    break;
  }
  meta.push({ i, ms: Date.now() - t0, path: target, window: g.window });
  if (i < count - 1) await new Promise((r) => setTimeout(r, gapMs));
}
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ t0, count: meta.length, gapMs, frames: meta }, null, 1));
console.log(`OK 抓了 ${meta.length} 帧 -> ${outDir}（总耗时 ${Date.now() - t0}ms，间隔 ${gapMs}ms）`);
