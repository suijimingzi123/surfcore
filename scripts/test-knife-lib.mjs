/**
 * test-knife-lib.mjs —— 刀的五步（src/memory/knife.js）单独测试（2026-12-13）
 *
 * 为什么单独测：§20.9.1 要求"每一步都能单独调用"，白天其它地方（注入前裁剪、
 * 收尾总结、失败复盘）会直接 import 这些函数，不再走整个脚本。所以它们的
 * 契约必须和脚本一样硬：
 *   · 只减不改（文本逐字不变）
 *   · 技能不剪、情绪不删、失败不剪
 *   · 重放是序列片段，不是随机散点
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const k = await import(`file:///${path.join(REPO, 'src', 'memory', 'knife.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const DAY = 86_400_000;
const now = Date.parse('2026-12-13T12:00:00+08:00');
const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();

// ① isProtected：pinned / anchor / identity / 近 3 天
{
  ok(k.isProtected({ pinned: true, createdAt: at(100) }, now), 'pinned 受保护');
  ok(k.isProtected({ anchor: true, createdAt: at(100) }, now), 'anchor 受保护');
  ok(k.isProtected({ layer: 'identity', createdAt: at(100) }, now), 'identity 受保护');
  ok(k.isProtected({ createdAt: at(1) }, now), '近 3 天受保护');
  eq(k.isProtected({ createdAt: at(10) }, now), false, '10 天前且无标记 → 不受保护');
}

// ② 分域判定
{
  ok(k.isSkill({ layer: 'skill' }), 'skill 判定');
  ok(k.isEmotion({ tags: ['emotion'] }), 'emotion（英文标签）');
  ok(k.isEmotion({ tags: ['情绪'] }), 'emotion（中文标签）');
  ok(k.isFailure({ text: '又没过，卡在第三波' }), '失败判定');
  eq(k.isFailure({ text: '今天天气不错' }), false, '普通句子不算失败');
}

// ③ 去重：保留最早原文 + hits 相加 + 不改文本
{
  const records = [
    { id: 'a', text: '今天打方舟又没过猎狗太快了', createdAt: at(40), hits: [at(39)] },
    { id: 'b', text: '今天打方舟又没过，猎狗太快了', createdAt: at(10), hits: [at(9), at(8)] },
    { id: 'c', text: '完全不同的另一件事', createdAt: at(10), hits: [] },
  ];
  const r = k.dedupeRecords(records, { now });
  eq(r.removeIds.length, 1, '应删掉 1 条重复');
  eq(r.removeIds[0], 'b', '删的是较晚那条（保留最早）');
  eq(r.hitMoves[0].keeperId, 'a', 'hits 并到最早那条');
  eq(r.hitMoves[0].addHits.length, 2, '两条 hits 都要并进来');
  ok(!r.removeIds.includes('c'), '不相似的不能合并');
}

// ④ 去重：技能/情绪不参与合并
{
  const records = [
    { id: 's1', text: '放干员要拖到绿格再松手', layer: 'skill', createdAt: at(40) },
    { id: 's2', text: '放干员要拖到绿格再松手', layer: 'skill', createdAt: at(10) },
    { id: 'e1', text: '那天她哭了，我记住了', tags: ['emotion'], createdAt: at(40) },
    { id: 'e2', text: '那天她哭了，我记住了', tags: ['emotion'], createdAt: at(10) },
  ];
  const r = k.dedupeRecords(records, { now });
  eq(r.removeIds.length, 0, '技能和情绪即使完全重复也不合并（保留各自的 hits）');
}

// ⑤ 剪枝：老且零 hits 才标；技能/情绪/失败一律跳过
{
  const records = [
    { id: 'old_plain', text: '很久以前的一般事情', createdAt: at(200), hits: [] },
    { id: 'old_used', text: '很久以前但用过', createdAt: at(200), hits: [at(100)] },
    { id: 'old_skill', text: '技能内容', layer: 'skill', createdAt: at(200), hits: [] },
    { id: 'old_emotion', text: '情绪内容', tags: ['emotion'], createdAt: at(200), hits: [] },
    { id: 'old_fail', text: '那次又没过，卡住了', createdAt: at(200), hits: [] },
    { id: 'fresh', text: '刚发生的事', createdAt: at(1), hits: [] },
  ];
  const ids = k.markDormant(records, { now });
  ok(ids.includes('old_plain'), '老的冷门记录应被标 dormant');
  ok(!ids.includes('old_used'), '有 hits 的不标');
  ok(!ids.includes('old_skill'), '技能不剪');
  ok(!ids.includes('old_emotion'), '情绪不删');
  ok(!ids.includes('old_fail'), '失败不剪');
  ok(!ids.includes('fresh'), '近 3 天不碰');
}

// ⑥ 重放：连续序列（按时间相邻），不是随机散点
{
  const records = [];
  for (let i = 0; i < 24; i += 1) {
    records.push({ id: `m${i}`, text: `第 ${i} 条内容够长的记录`, createdAt: new Date(now - (24 - i) * 60_000).toISOString(), hits: [] });
  }
  const picked = k.pickReplay(records, { now });
  ok(picked.length >= 5 && picked.length <= 10, `重放条数应在 5~10（实际 ${picked.length}）`);
  const idx = picked.map((r) => Number(r.id.slice(1)));
  for (let i = 1; i < idx.length; i += 1) eq(idx[i], idx[i - 1] + 1, '重放必须是连续片段');
}

// ⑦ 排练：只抽失败、按时间倒序、有上限
{
  const records = [
    { id: 'f1', text: '方舟又没过，猎狗跑得太快了，第三波就崩了', createdAt: at(2), hits: [] },
    { id: 'f2', text: '这个关也打不过，试了三次就放弃了', createdAt: at(1), hits: [] },
    { id: 'ok1', text: '今天很顺利，一次过', createdAt: at(1), hits: [] },
  ];
  const picked = k.pickRehearsal(records, { rules: { ...k.DEFAULT_RULES, rehearsalMax: 1 } });
  eq(picked.length, 1, '受 rehearsalMax 限制');
  eq(picked[0].id, 'f2', '取最近的那条失败');
}

// ⑧ 相似度函数本身
{
  eq(k.similarity('abc', 'abc'), 1, '完全相同 → 1');
  eq(k.similarity('', 'x'), 0, '空串 → 0');
  ok(k.similarity('今天打方舟没过', '今天打方舟也没过') > 0.5, '相近文本相似度应较高');
  ok(k.similarity('今天打方舟', '明天下雨了') < 0.2, '无关文本相似度应很低');
}

console.log(`✅ 刀的五个步骤测试通过（${checks} 项断言）`);
