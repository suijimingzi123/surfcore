/**
 * test-social-memory.mjs —— 轻量记忆新鲜度过滤（2026-12-12 事故后）
 *
 * 事故：私聊注入里挂了一条 68 小时前的「进行中话题」，因为注入端没做过期过滤。
 * 这里钉住：过期不注入、没时间戳不注入、条数有上限、想说没说的按 expiresAt 走。
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { liveTopics, liveThoughts, TOPIC_TTL_MS, TOPIC_SHOW_MAX } = await import(`file:///${path.join(REPO, 'src', 'social-memory.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const now = Date.now();
const H = 3_600_000;
const topic = (text, hoursAgo) => ({ text, lastMentionAt: now - hoursAgo * H });

// ① 事故复现：68 小时前的话题必须被滤掉
{
  const stale = topic('主人答应明天让我自己上手打一局方舟', 68);
  eq(liveTopics([stale], { now }).length, 0, '68 小时前的话题不能再注入（12-12 事故）');
}

// ② 新鲜的还在
{
  const fresh = topic('在聊记忆系统', 1);
  eq(liveTopics([fresh], { now }).length, 1, '1 小时前的话题要保留');
}

// ③ 边界：刚好 23.9 小时保留、24.1 小时丢弃
{
  eq(liveTopics([topic('a', 23.9)], { now }).length, 1, '23.9 小时 → 保留');
  eq(liveTopics([topic('b', 24.1)], { now }).length, 0, '24.1 小时 → 丢弃');
}

// ④ 没有时间戳的不注入（否则会永久挂住）
{
  eq(liveTopics([{ text: '没有时间戳' }], { now }).length, 0, '没有 lastMentionAt 的话题不注入');
  eq(liveTopics([{ text: '零时间戳', lastMentionAt: 0 }], { now }).length, 0, 'lastMentionAt=0 不注入');
}

// ⑤ 空文本不要
{
  eq(liveTopics([{ text: '   ', lastMentionAt: now }], { now }).length, 0, '空白话题不注入');
  eq(liveTopics(null, { now }).length, 0, 'null 输入不炸');
}

// ⑥ 条数上限：只留最近 N 条
{
  const many = Array.from({ length: 20 }, (_, i) => topic('t' + i, i * 0.1));
  eq(liveTopics(many, { now }).length, TOPIC_SHOW_MAX, `最多展示 ${TOPIC_SHOW_MAX} 条`);
  const picked = liveTopics(many, { now });
  ok(picked[picked.length - 1].text === 't0', '保留的是最近提到的那些（按时间取末尾）');
}

// ⑦ 想说没说的：按 expiresAt 过期
{
  const alive = { text: '想问她吃没吃饭', createdAt: now - 10 * 60_000, expiresAt: now + H };
  const dead = { text: '过期想法', createdAt: now - 3 * H, expiresAt: now - H };
  eq(liveThoughts([alive], { now }).length, 1, '没过期的想法要保留');
  eq(liveThoughts([dead], { now }).length, 0, '过期想法要丢弃');
}

// ⑧ 想说没说的：没有 expiresAt 时按创建时间算
{
  eq(liveThoughts([{ text: '刚想到', createdAt: now - 600_000 }], { now }).length, 1, '10 分钟前的想法保留');
  eq(liveThoughts([{ text: '很久以前', createdAt: now - 5 * H }], { now }).length, 0, '5 小时前的想法丢弃');
}

// ⑨ TTL 常量合理
{
  ok(TOPIC_TTL_MS === 24 * H, '话题 TTL 是 24 小时');
}

console.log(`✅ 轻量记忆过滤测试通过（${checks} 项断言）`);
