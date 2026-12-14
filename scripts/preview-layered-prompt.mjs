/**
 * preview-layered-prompt.mjs —— 生成"分层命中注入"的预览（不切换线上）
 *
 * 用法：
 *   node scripts/preview-layered-prompt.mjs
 *
 * 只读真实记忆卡 → 算出两种场景下的注入文本 → 打印 + 写 state/layered-preview.md
 * **不改任何线上文件**，注入块仍是老的。
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MOD = (name) => import(`file:///${path.join(REPO, 'src', name).replace(/\\/g, '/')}`);

const { resolveMemoryCardPaths, loadMemoryCard, renderMemoryCard } = await MOD('memory-card.js');
const { renderLayeredPrompt } = await MOD('memory-prompt-layered.js');

const MEMORY_DIR = process.env.MEMORY_DIR
  || path.join(process.env.USERPROFILE || '', '.dsh', 'surfcore', 'characters', 'char-mvtlbkwp', 'memory');

if (!fs.existsSync(MEMORY_DIR)) {
  console.error(`找不到记忆目录：${MEMORY_DIR}`);
  process.exit(1);
}
const paths = resolveMemoryCardPaths(MEMORY_DIR);
const card = loadMemoryCard(paths);
if (!card) {
  console.error('读不到记忆卡');
  process.exit(1);
}

const now = Date.now();
const scenes = [
  ['game', '明日方舟 部署 干员 0-5 关卡 敌人 绿格'],
  ['chat', '群里 私聊 聊天 主人'],
];
// 演示用技能：直接取自她真实游戏笔记里已经验证过的做法。
// 线上这些会由 P1 的「晋级」从流水记录里长出来（layer==='skill'），这里只是先把格式跑给你看。
const DEMO_SKILLS = [
  { title: '放干员', text: '点卡片上半截(y≈655) → 拖到绿格(500ms) → 从干员身上拖方向；点格子不生效', tags: ['部署', '放人', '方舟'] },
  { title: '0-5 打法', text: '24 个怪 + 高速猎狗；至少带 1 远程(狙/术) + 1 医疗，光地面阻挡会被穿', tags: ['0-5', '关卡', '方舟'] },
  { title: '卡住别硬猜', text: '看不懂的界面先 game_screen，或 qq_tell_gui 叫主人，别乱点', tags: ['方舟', '卡住'] },
];
const out = ['# 分层注入预览（P2）', '', `> 生成时间：${new Date(now).toLocaleString('zh-CN', { hour12: false })}`,
  `> 记录总数：${card.records.length}（其中已晋级 skill：${card.records.filter((r) => r.layer === 'skill').length}）`,
  '> 演示技能 3 条（取自她真实游戏笔记，线上会由"晋级"自动产生）', ''];

for (const [scene, context] of scenes) {
  const r = renderLayeredPrompt(card, { scene, context, now, skills: DEMO_SKILLS });
  out.push(`## 场景：${scene}`, '', '```text', r.text || '(空)', '```', '',
    `> 统计：索引 ${r.stats.indexItems} 项 · 命中 ${r.stats.hitItems} 条 · 近期 ${r.stats.recentItems} 条 · 共 ${r.stats.chars} 字`,
    `> 命中内容：${r.stats.matched.join(' | ') || '(无)'}`, '');
}

// 对比：老注入块的规模
const legacyQq = renderMemoryCard(card, { platform: 'qq', maxChars: 6000, now });
out.push('## 对比', '',
  `- 老注入块（platform=qq，上限 6000）：**${legacyQq.length} 字**`,
  `- 新分层（game 场景）：**${renderLayeredPrompt(card, { scene: 'game', context: scenes[0][1], now, skills: DEMO_SKILLS }).stats.chars} 字**`,
  `- 新分层（chat 场景）：**${renderLayeredPrompt(card, { scene: 'chat', context: scenes[1][1], now, skills: DEMO_SKILLS }).stats.chars} 字**`,
  '');

const file = path.join(REPO, 'state', 'layered-preview.md');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, out.join('\n'), 'utf8');

console.log(out.join('\n'));
console.log(`\n预览已写入：${file}`);

