/**
 * night-knife.mjs —— 夜间刀（CLI 外壳）
 *
 * 真正的逻辑都在 `src/memory/knife.js`（2026-12-13 拆出，见设计文档 §20.9.1
 * "刀要能单独调用每一步"）。本文件只负责：读文件、调那几步、落盘、写报告。
 *
 * 设计见 `记忆系统-人脑模型设计-2026-12-12.md` §20。核心一句话：
 *   **刀只做"减"，不做"改"。**
 *
 * 安全约束（硬性）：
 *   · pinned / anchor / identity / 近 3 天 的记录**永不处理**
 *   · 合并只删重复项，**绝不改写文本**
 *   · 任何写盘前先备份到 _quarantine/night-knife-<日期>/
 *   · 默认 --dry（只报告不写），要写必须显式 --apply
 *   · dry-run 的报告写到 *.dry.json，**不覆盖正式报告**
 *
 * 用法：
 *   node scripts/night-knife.mjs                      # 只读
 *   node scripts/night-knife.mjs --apply              # 真写
 *   node scripts/night-knife.mjs --trim-chat --apply  # 连带裁最近聊天记录
 */
import fs from 'node:fs';
import { characterMemoryFiles } from '../src/platform/character-store.js';
import os from 'node:os';
import path from 'node:path';
import * as library from '../src/library.js';
import * as knife from '../src/memory/knife.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const MEM_DIR = characterMemoryFiles().dir;

// 路径可被环境变量覆盖：测试用临时目录，绝不碰真实文件
const OUT_DIR = process.env.NIGHT_KNIFE_OUT || path.join(REPO, 'state');
const CARD = process.env.NIGHT_KNIFE_CARD || path.join(MEM_DIR, 'memory-card.json');
const SOCIAL = process.env.NIGHT_KNIFE_SOCIAL || path.join(REPO, 'state', 'social-v2.json');
const REPLAY = path.join(OUT_DIR, 'night-replay.md');
const REHEARSAL = path.join(OUT_DIR, 'night-rehearsal.md');
const REPORT = path.join(OUT_DIR, 'night-knife-report.json');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const TRIM_CHAT = argv.includes('--trim-chat');
const now = Date.now();

// 分域规则：可用环境变量单独关掉（可塑性，见 §22）
const RULES = {
  ...knife.DEFAULT_RULES,
  protectSkill: process.env.NIGHT_KNIFE_SKILL_PROTECT !== '0',
  protectEmotion: process.env.NIGHT_KNIFE_EMOTION_PROTECT !== '0',
  protectFailure: process.env.NIGHT_KNIFE_FAILURE_PROTECT !== '0',
};

const log = [];
const say = (s) => { log.push(s); console.log(s); };

if (!fs.existsSync(CARD)) { console.error('找不到记忆卡：' + CARD); process.exit(1); }
const card = JSON.parse(fs.readFileSync(CARD, 'utf8'));
const records = Array.isArray(card.records) ? card.records : [];
say(`记忆卡记录: ${records.length} 条`);

// ① 去重
const dedupe = knife.dedupeRecords(records, { now, rules: RULES });
say(`② 去重: 合并 ${dedupe.groups} 组，可删除重复项 ${dedupe.removeIds.length} 条（保留最早那条原文，hits 相加）`);

// ② 剪枝（只标 dormant）
const dormantIds = knife.markDormant(records, { now, rules: RULES, skipIds: dedupe.removeIds });
say(`③ 剪枝: ${dormantIds.length} 条超过 ${RULES.dormantDays} 天且从未被引用 → 打 dormant 标记（不删、不降层）`);
say(`   受保护跳过: 技能 ${records.filter((r) => RULES.protectSkill && knife.isSkill(r)).length} 条 · 情绪 ${records.filter((r) => RULES.protectEmotion && knife.isEmotion(r)).length} 条 · 失败 ${records.filter((r) => RULES.protectFailure && knife.isFailure(r)).length} 条`);

// ③ 重放（序列片段）
const replayPick = knife.pickReplay(records, { now, rules: RULES });
say(`④ 重放: 今天 ${records.filter((r) => knife.lastSeenOf(r) >= new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()).length} 条 → 按顺序取最后 ${replayPick.length} 条（原句，不改写）`);

// ④ 失败备忘
const rehearsalPick = knife.pickRehearsal(records, { rules: RULES });
say(`⑤ 失败备忘: 抽出 ${rehearsalPick.length} 条（原句；这是清单，不是模拟演练）`);

// ⑤ 聊天记录降采样（默认关）
let chatTrim = null;
if (TRIM_CHAT && fs.existsSync(SOCIAL)) {
  const social = JSON.parse(fs.readFileSync(SOCIAL, 'utf8'));
  let before = 0;
  let after = 0;
  for (const st of Object.values(social.conversations ?? {})) {
    if (!Array.isArray(st.recentMessages)) continue;
    before += st.recentMessages.length;
    st.recentMessages = st.recentMessages.slice(-40);
    after += st.recentMessages.length;
  }
  chatTrim = { before, after };
  say(`① 降采样(聊天): recentMessages ${before} → ${after} 条`);
} else {
  say('① 降采样(聊天): 未开启（要开加 --trim-chat）');
}

// ⑥ 库同步：并库 + 算边 + 话题（零 token）
let libraryStat = null;
try {
  const existing = new Set(library.readEntries({ dir: OUT_DIR }).map((e) => e.id));
  let added = 0;
  for (const r of records) {
    const text = String(r?.text ?? '').trim();
    if (text.length < 6) continue;
    const id = `card_${r.id}`;
    if (existing.has(id)) continue;
    library.appendEntry({
      id,
      at: r.lastSeenAt || r.createdAt || new Date().toISOString(),
      lane: r.layer === 'skill' ? 'skill' : (r.platform === 'bili' ? 'bili' : 'qq'),
      text,
      tags: Array.isArray(r.tags) ? r.tags : [],
      refs: [],
    }, { dir: OUT_DIR });
    existing.add(id);
    added += 1;
  }
  const libRecords = library.readEntries({ dir: OUT_DIR });
  const libEdges = library.buildLabelEdges(libRecords, { windowMs: 5 * 60_000, minWeight: 1.2, maxPerNode: 8 });
  library.saveEdges(libEdges, { dir: OUT_DIR });
  const topics = library.tagHubs(libEdges, libRecords, { topN: 12 });
  fs.writeFileSync(path.join(OUT_DIR, 'library-topics.md'), [
    '# 她对什么感兴趣（按显式标签的连接权重）',
    '',
    '> 夜间刀自动算的；**只统计显式标签/引用/同来源相邻**，不从文本猜词。',
    '',
    ...topics.map((x) => `- ${x.topic}（${x.score}，牵涉 ${x.records} 条）`),
    '',
  ].join('\n'), 'utf8');
  libraryStat = { added, records: libRecords.length, edges: libEdges.length, topics: topics.slice(0, 5) };
  say(`⑥ 库同步: 新增 ${added} 条 → 库 ${libRecords.length} 条 · 边 ${libEdges.length} 条 · 话题 ${topics.length} 个`);
  say('   话题前五: ' + topics.slice(0, 5).map((x) => `${x.topic}(${x.score})`).join(' / '));
} catch (error) {
  say('⑥ 库同步失败: ' + (error?.message ?? error));
}

const report = {
  at: new Date().toISOString(),
  applied: APPLY,
  records: records.length,
  dupGroups: dedupe.groups,
  mergeRemove: dedupe.removeIds.length,
  dormant: dormantIds.length,
  replay: replayPick.map((r) => String(r.text).slice(0, 120)),
  rehearsal: rehearsalPick.map((r) => String(r.text).slice(0, 120)),
  chatTrim,
  library: libraryStat,
  log,
};

if (!APPLY) {
  say('\n（只读模式：没有写任何文件。要真写加 --apply）');
  // dry-run 不覆盖正式报告，否则框架检查会误判"夜刀没跑"
  fs.writeFileSync(REPORT.replace(/\.json$/, '.dry.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
  process.exit(0);
}

// 真写：备份 → 改 → 写回
const bakDir = path.join(REPO, '_quarantine', `night-knife-${new Date().toISOString().slice(0, 10)}`);
fs.mkdirSync(bakDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(CARD, path.join(bakDir, `memory-card.${stamp}.json`));
if (TRIM_CHAT && fs.existsSync(SOCIAL)) fs.copyFileSync(SOCIAL, path.join(bakDir, `social-v2.${stamp}.json`));

// 合并 hits（不改文本）
for (const mv of dedupe.hitMoves) {
  const keeper = records.find((r) => r.id === mv.keeperId);
  if (keeper && mv.addHits.length) {
    keeper.hits = [...new Set([...knife.hitsOf(keeper), ...mv.addHits])].slice(-50);
  }
}
const removeSet = new Set(dedupe.removeIds);
const dormantSet = new Set(dormantIds);
card.records = records.filter((r) => !removeSet.has(r.id));
for (const r of card.records) if (dormantSet.has(r.id)) r.dormant = true;
card.nightKnifeAt = new Date().toISOString();
fs.writeFileSync(CARD, `${JSON.stringify(card, null, 2)}\n`, 'utf8');

fs.writeFileSync(REPLAY, [
  `# 今天发生了什么（${new Date().toLocaleDateString('zh-CN')}）`,
  '',
  '> 夜间刀自动抽取，**原句未改写**；只是挑了几段。',
  '',
  ...replayPick.map((r) => `- ${String(r.text).replace(/\s+/g, ' ').slice(0, 200)}`),
  '',
].join('\n'), 'utf8');

fs.writeFileSync(REHEARSAL, [
  '# 下次小心（失败/卡住的原句清单）',
  '',
  '> 夜间刀自动抽取，**原句未改写**。这只是清单，不是模拟演练。',
  '',
  ...rehearsalPick.map((r) => `- ${String(r.text).replace(/\s+/g, ' ').slice(0, 200)}`),
  '',
].join('\n'), 'utf8');

if (chatTrim && fs.existsSync(SOCIAL)) {
  const social = JSON.parse(fs.readFileSync(SOCIAL, 'utf8'));
  for (const st of Object.values(social.conversations ?? {})) {
    if (Array.isArray(st.recentMessages)) st.recentMessages = st.recentMessages.slice(-40);
  }
  fs.writeFileSync(SOCIAL, `${JSON.stringify(social, null, 1)}\n`, 'utf8');
}

report.applied = true;
report.after = card.records.length;
report.backup = bakDir;
fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 1)}\n`, 'utf8');
say(`\n✅ 已写入：记录 ${records.length} → ${card.records.length} 条`);
say(`   备份: ${bakDir}`);
say(`   重放: ${REPLAY}`);
say(`   排练: ${REHEARSAL}`);
