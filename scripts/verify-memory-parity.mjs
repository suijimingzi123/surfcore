/**
 * verify-memory-parity.mjs —— "双跑校验"：桥接读到的 vs 接口算出的（2026-12-13）
 *
 * 目的（主人要求）：切桥接之前，先证明两条路对**同一份数据**给出**同一个结果**。
 *   A 路（现状，桥接实际用的）：直接读注入文件
 *       · 有 memory-card-prompt-qq-groups.json 且含该 key → 用它
 *       · 否则读 memory-card-prompt-qq.md
 *   B 路（新接口，将来用的）：从记忆卡现算分层注入块
 *
 * 输出：长度差、是否完全一致、A 有但 B 没有的条目、B 有但 A 没有的条目。
 * **只读**，不写任何文件、不改运行路径。
 *
 * 用法：node scripts/verify-memory-parity.mjs [--key private:100001]
 */
import fs from 'node:fs';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MEM_DIR = characterMemoryFiles().dir;
const SKILLS = path.join(REPO, 'state', 'skills.json');

const keyArgIdx = process.argv.indexOf('--key');
let KEY = keyArgIdx >= 0 ? String(process.argv[keyArgIdx + 1] || '') : '';
if (!KEY) {
  try {
    const gf = path.join(MEM_DIR, 'memory-card-prompt-qq-groups.json');
    const keys = Object.keys(JSON.parse(fs.readFileSync(gf, 'utf8'))?.blocks ?? {});
    KEY = keys[0] || 'private:100001';
  } catch { KEY = 'private:100001'; }
}

const { loadMemoryCard, resolveMemoryCardPaths } = await import(`file:///${path.join(REPO, 'src', 'memory-card.js').replace(/\\/g, '/')}`);
const { renderLayeredPrompt } = await import(`file:///${path.join(REPO, 'src', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);
const { createNarrativeProvider, assertProvider } = await import(`file:///${path.join(REPO, 'src', 'memory-provider.js').replace(/\\/g, '/')}`);

/** A 路：完全照桥接的读法（文件优先、按 key 取块）。 */
function bridgeBlock(key) {
  const groupsFile = path.join(MEM_DIR, 'memory-card-prompt-qq-groups.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(groupsFile, 'utf8'));
    const blocks = parsed?.blocks ?? {};
    if (Object.prototype.hasOwnProperty.call(blocks, key)) {
      return { text: String(blocks[key] ?? '').trim(), source: `groups.json[${key}]` };
    }
  } catch {}
  const promptFile = path.join(MEM_DIR, 'memory-card-prompt-qq.md');
  try {
    return { text: fs.readFileSync(promptFile, 'utf8').trim(), source: 'prompt-qq.md' };
  } catch {
    return { text: '', source: '(都没有)' };
  }
}

/** B 路：接口/provider 现算。 */
async function providerBlock(key) {
  const card = loadMemoryCard(resolveMemoryCardPaths(MEM_DIR));
  if (!card) return { text: '', source: '(读不到卡)' };
  let seeds = [];
  try { seeds = JSON.parse(fs.readFileSync(SKILLS, 'utf8')); } catch {}
  const scene = key.startsWith('group:') || key.startsWith('private:') ? 'chat' : 'game';
  const context = scene === 'chat' ? '群里 私聊 聊天 主人' : '明日方舟 部署 干员 关卡 敌人 绿格';
  // 接收箱预览按会话过滤（与插件 memory-card.js 一致）
  let attentionItems = [];
  try {
    const { loadAttentionStore } = await import(`file:///${path.join(REPO, 'memory-core', 'attention-store.js').replace(/\\/g, '/')}`);
    const ast = loadAttentionStore(REPO);
    attentionItems = (ast.items || []).filter((x) => x.state === 'unread' && String(x.channel) === key).slice(-3).reverse();
  } catch {}
  const r = renderLayeredPrompt(card, { scene, context, now: Date.now(), skills: seeds, attentionItems });
  const header = '（记忆按"索引 + 命中 + 近期"给，不是全部背一遍；需要更多可用 qq_memory_search 查原文）';
  const text = r.text ? `${header}\n\n${r.text}` : '';
  const provider = createNarrativeProvider({
    memoryCardPromptBlock: () => text,
    recallFullMemory: async () => [],
    memoryCardPaths: () => ({ dir: MEM_DIR }),
  });
  assertProvider(provider);
  return { text: provider.promptBlock(key).trim(), source: `provider:${provider.id}` };
}

const a = bridgeBlock(KEY);
const b = await providerBlock(KEY);

const linesOf = (t) => String(t ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
const setA = new Set(linesOf(a.text));
const setB = new Set(linesOf(b.text));
const onlyA = [...setA].filter((x) => !setB.has(x));
const onlyB = [...setB].filter((x) => !setA.has(x));

console.log(`对比 key = ${KEY}`);
console.log(`A（桥接现在读的）: ${a.source}  ${a.text.length} 字`);
console.log(`B（接口算出的）  : ${b.source}  ${b.text.length} 字`);
console.log(`字节级完全一致: ${a.text === b.text ? '是' : '否'}`);
console.log(`行数: A=${setA.size} B=${setB.size} 只在A=${onlyA.length} 只在B=${onlyB.length}`);

if (onlyA.length) {
  console.log('\n只在 A（桥接有、接口没有）：');
  for (const x of onlyA.slice(0, 8)) console.log('  - ' + x.slice(0, 90));
}
if (onlyB.length) {
  console.log('\n只在 B（接口有、桥接没有）：');
  for (const x of onlyB.slice(0, 8)) console.log('  + ' + x.slice(0, 90));
}

const verdict = a.text === b.text ? 'PASS 完全一致，可以切' : (onlyA.length || onlyB.length) ? 'DIFF 有差异，切之前要确认' : 'PASS 内容相同（仅空白差异）';
console.log('\n结论: ' + verdict);
