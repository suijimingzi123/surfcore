/**
 * test-memory-layered.mjs —— 分层/命中注入的行为测试（P2，2026-12-12）
 *
 * 覆盖的是"用错数据"类的坑：
 *   · 空卡/字段缺失不能抛异常
 *   · 命中必须只看 tags+title（正文里出现「主人」这种常用词不能算命中）
 *   · 命中条数、每条字数、索引条数都必须受预算约束
 *   · 太短的复读（"没有啊"）不能进近期
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { renderLayeredPrompt, LAYERED_DEFAULTS } = await import(`file:///${path.join(REPO, 'src', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);

const now = Date.now();
const DAY = 86_400_000;
let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const skill = (title, text, tags = []) => ({ layer: 'skill', title, text, tags, hits: [new Date(now - DAY).toISOString()] });
const recentRec = (text, daysAgo = 0.5) => ({ layer: 'recent', text, hits: [new Date(now - daysAgo * DAY).toISOString()] });

// ── ① 空卡不能炸 ──────────────────────────────────────────────
{
  for (const card of [null, undefined, {}, { records: null }, { records: [] }]) {
    const r = renderLayeredPrompt(card, { scene: 'game', now });
    eq(typeof r.text, 'string', '空卡也要返回字符串');
    eq(r.text, '', '空卡输出为空');
    ok(r.stats && r.stats.chars === 0, '空卡统计为 0');
  }
}

// ── ② 只有流水、没有技能 → 索引/命中为空，近期有内容 ──────────
{
  const card = { records: [recentRec('今天和主人聊了很久关于记忆系统的事情')] };
  const r = renderLayeredPrompt(card, { scene: 'chat', now });
  eq(r.stats.indexItems, 0, '没有 skill 记录时索引为空');
  eq(r.stats.hitItems, 0, '没有 skill 记录时命中为空');
  ok(r.stats.recentItems >= 1, '近期应该有条目');
  ok(!r.text.includes('我会的本事'), '没有技能时不该出现索引小标题');
}

// ── ③ 命中规则：只看 tags + title，不看正文 ───────────────────
{
  // 这条正文里有"主人"，但 tags/title 都不含 chat 触发词 → 不该命中
  const card = { records: [skill('卡住别硬猜', '看不懂的界面就去问主人，别乱点', ['方舟', '卡住'])] };
  const chat = renderLayeredPrompt(card, { scene: 'chat', context: '群里 私聊 聊天 主人', now });
  eq(chat.stats.hitItems, 0, '正文含"主人"不能算命中（只看 tags+title）');
  const game = renderLayeredPrompt(card, { scene: 'game', context: '明日方舟 关卡', now });
  eq(game.stats.hitItems, 1, 'tags 命中方舟 → 应该命中');
}

// ── ④ 预算：条数与字数 ────────────────────────────────────────
{
  const many = Array.from({ length: 8 }, (_, i) => skill(`技能${i}`, '方舟部署的详细做法'.repeat(20), ['方舟']));
  const r = renderLayeredPrompt({ records: many }, { scene: 'game', context: '明日方舟', now });
  ok(r.stats.hitItems <= LAYERED_DEFAULTS.hitMaxItems, `命中条数 ≤ ${LAYERED_DEFAULTS.hitMaxItems}（实际 ${r.stats.hitItems}）`);
  ok(r.stats.indexItems <= LAYERED_DEFAULTS.indexMaxItems, `索引条数 ≤ ${LAYERED_DEFAULTS.indexMaxItems}（实际 ${r.stats.indexItems}）`);
  for (const line of r.text.split('\n').filter((l) => l.startsWith('- **'))) {
    ok(line.length <= LAYERED_DEFAULTS.hitChars + 12, `单条命中不能超长（实际 ${line.length}）`);
  }
  ok(r.stats.chars < 800, `总字数应该在几百字量级（实际 ${r.stats.chars}）`);
}

// ── ⑤ 太短的复读不进近期 ──────────────────────────────────────
{
  const card = { records: [recentRec('没有啊'), recentRec('好'), recentRec('今天和主人讨论了记忆怎么加固的问题')] };
  const r = renderLayeredPrompt(card, { scene: 'chat', now });
  eq(r.stats.recentItems, 1, '只有 ≥12 字的那条能进近期');
  ok(r.text.includes('记忆怎么加固'), '长记录要出现');
  ok(!r.text.includes('没有啊'), '短复读不能出现');
}

// ── ⑥ 超出时间窗口的旧记录不进近期 ────────────────────────────
{
  const card = { records: [recentRec('上周三发生过一件很长很长的事情忘了没有', 9)] };
  const r = renderLayeredPrompt(card, { scene: 'chat', now });
  eq(r.stats.recentItems, 0, `超过 ${LAYERED_DEFAULTS.recentDays} 天的记录不进近期`);
}

// ── ⑦ 幂等：同样输入两次结果一致 ──────────────────────────────
{
  const card = { records: [skill('放干员', '点卡片上半截再拖到绿格', ['方舟']), recentRec('今天打了一局方舟结果没过去')] };
  const a = renderLayeredPrompt(card, { scene: 'game', context: '明日方舟', now });
  const b = renderLayeredPrompt(card, { scene: 'game', context: '明日方舟', now });
  eq(a.text, b.text, '同样输入必须得到同样输出（不能随机）');
}

console.log(`✅ 分层注入行为测试通过（${checks} 项断言）`);
