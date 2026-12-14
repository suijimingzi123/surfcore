/**
 * test-core-shells.mjs —— 兼容壳守护（2026-12-13 插件化第 1 批）
 *
 * 为什么要有：搬家后旧路径留的是"转发壳"。如果哪天有人图省事往壳里写逻辑，
 * 就会出现"两份实现"，改一处不生效——这是最难查的一类 bug。
 *
 * 规则：
 *   · 壳文件必须 ≤ 8 行
 *   · 必须只有 export * / export { } from，不能有函数/常量定义
 *   · memory-core/index.js 必须能 import 成功，且导出数量够多
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };

const SHELLS = [
  'src/memory-card.js',
  'src/memory-prompt-layered.js',
  'src/memory-provider.js',
  'src/memory-archive.js',
  'src/library.js',
  'src/scene-detect.js',
  'src/settings-schema.js',
  'src/social-memory.js',
  'src/memory/strength.js',
  'src/memory/knife.js',
];

for (const rel of SHELLS) {
  const file = path.join(REPO, rel);
  ok(fs.existsSync(file), `壳必须存在：${rel}`);
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split('\n').filter((l) => l.trim() && !l.trim().startsWith('//'));
  ok(lines.length <= 8, `${rel} 的壳不能超过 8 行（实际 ${lines.length} 行）`);
  ok(/export \* from '\.\.\/memory-core\//.test(src) || /export \* from '\.\.\/\.\.\/memory-core\//.test(src),
    `${rel} 必须是 export * from memory-core/ 的转发`);
  ok(!/function |const |let |class /.test(src), `${rel} 的壳里不许写逻辑`);
}

// 核心统一出口能 import，且导出够多
{
  const core = await import(`file:///${path.join(REPO, 'memory-core', 'index.js').replace(/\\/g, '/')}`);
  const names = Object.keys(core);
  ok(names.length >= 40, `memory-core/index.js 导出数量应 ≥40（实际 ${names.length}）`);
  for (const must of ['loadMemoryCard', 'renderMemoryCard', 'renderLayeredPrompt', 'dedupeRecords', 'markDormant', 'pickReplay', 'buildLabelEdges', 'detectScene', 'resolveSwitches']) {
    ok(names.includes(must), `memory-core 必须导出 ${must}`);
  }
}

console.log(`✅ 兼容壳守护通过（${checks} 项断言）`);
