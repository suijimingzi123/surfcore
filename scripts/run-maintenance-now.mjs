/**
 * run-maintenance-now.mjs —— 手动触发一次记忆维护（和插件定时器调用同一个函数）
 *
 * 用途：改完配置/代码后不必等 10 分钟，立刻让它跑一次并打印结果。
 * 安全：内部就是插件自己的 runMemoryCardMaintenance，写盘前已有备份机制。
 *
 * 用法：node scripts/run-maintenance-now.mjs [--dry]
 */
import fs from 'node:fs';
import { surfcoreHome } from '../src/platform/paths.js';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const lib = await import(`file:///${path.join(REPO, 'plugins', 'surfcore', 'lib', 'memory-card.js').replace(/\\/g, '/')}`);

const PROMPT = characterMemoryFiles().promptQq;
const before = fs.existsSync(PROMPT) ? { mtime: fs.statSync(PROMPT).mtimeMs, size: fs.statSync(PROMPT).size } : null;

const cfg = JSON.parse(fs.readFileSync(path.join(surfcoreHome(), 'config.json'), 'utf8'));
console.log('配置里的开关：memoryCard.layered =', JSON.stringify(cfg.memoryCard?.layered ?? null));

const r = await lib.runMemoryCardMaintenance({});
console.log('维护返回：ok=' + r.ok + ' changed=' + r.changed + ' 新增(' + r.addedQq + '/' + r.addedBili + '/' + r.addedPet + ')');

const after = fs.existsSync(PROMPT) ? { mtime: fs.statSync(PROMPT).mtimeMs, size: fs.statSync(PROMPT).size } : null;
console.log('提示词文件：' + (before ? before.size : 0) + ' 字节 → ' + (after ? after.size : 0) + ' 字节，' + (before && after && before.mtime !== after.mtime ? '已改写' : '未变化'));

if (after) {
  const head = fs.readFileSync(PROMPT, 'utf8').split('\n').slice(0, 8).join('\n');
  console.log('── 现在的前几行 ──');
  console.log(head);
  const layered = /索引 \+ 命中|我会的本事/.test(head);
  console.log('\n是分层格式吗：' + (layered ? '是 ✅' : '否 ❌（开关没生效或代码没加载）'));
}
