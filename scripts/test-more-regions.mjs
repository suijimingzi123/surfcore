// SPDX-License-Identifier: MIT
// 元记忆 / 心境 / 自传体（2026-12-19）
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (f) => import(`file:///${path.join(REPO, 'memory-core', f).replace(/\\/g, '/')}`);
const { markVerified, markRefuted, epistemicStats } = await imp('metamemory.js');
const { detectMood, extractAffect, currentMood } = await imp('affect.js');
const { detectMilestone, extractMilestone, listMilestones } = await imp('autobio.js');
const { normalizeCard, ingestInboxLines } = await imp('memory-card.js');
const { renderLayeredPrompt } = await imp('memory-prompt-layered.js');

const now = Date.parse('2026-12-19T12:00:00+08:00');
const recs = [
  { id: 'a', text: '她喜欢紫色', confidence: undefined },
  { id: 'b', text: '以前说过不吃辣', confidence: undefined },
];

// ① 元记忆
assert.equal(markVerified(recs, '紫色', { now, confidence: 0.95 }), 1);
assert.equal(recs[0].refuted, false);
assert.equal(markRefuted(recs, '不吃辣', now), 1);
assert.equal(recs[1].refuted, true);
const st = epistemicStats(recs);
assert.equal(st.refuted, 1);
assert.equal(st.high, 1);

// ② 心境
assert.equal(detectMood('今天好开心哈哈').mood, '开心');
assert.equal(detectMood('嗯'), null);
const card = normalizeCard({ records: [] });
const m = extractAffect('今天好开心哈哈', now);
card.records.push(m);
const cm = currentMood(card.records, { now: now + 60_000 });
assert.equal(cm.mood, '开心');
const out = renderLayeredPrompt(card, { scene: 'chat', now: now + 60_000 });
assert.ok(out.text.includes('此刻心情'), '6h 内的心境要出现在注入');
assert.equal(out.stats.mood, '开心');
const outOld = renderLayeredPrompt(card, { scene: 'chat', now: now + 7 * 3600_000 });
assert.ok(!outOld.text.includes('此刻心情'), '超过 6h 不出现');

// ③ 自传体
assert.equal(detectMilestone('第一次一起玩方舟'), true);
assert.equal(detectMilestone('今天吃了饭'), false);
assert.equal(detectMilestone('第一次玩游戏'), false, '裸“第一次”不算她的里程碑');
assert.equal(detectMilestone('第一次和你一起玩游戏'), true);
assert.ok(extractMilestone('第一次一起玩方舟', now));
const c2 = normalizeCard({});
ingestInboxLines(c2, [JSON.stringify({ text: '第一次一起玩方舟', isOwner: true, at: new Date(now).toISOString(), kind: 'private', senderId: '1', platform: 'qq', conversationKey: 'private:1' })], {}, now);
const auto = (c2.records || []).find((r) => r.source === 'autobio-auto');
assert.ok(auto, '里程碑消息要能自动建自传体记录');
assert.equal(auto.region, 'autobio');
assert.ok(listMilestones(c2.records).length >= 1);

// ④ 被否证的不进注入
const c3 = normalizeCard({ records: [] });
c3.records.push({ id: 'x', text: '她说过喜欢红色', kind: 'fact', region: 'em', createdAt: new Date(now).toISOString(), lastSeenAt: new Date(now).toISOString(), hits: [new Date(now).toISOString()], refuted: true });
const out3 = renderLayeredPrompt(c3, { scene: 'chat', now });
assert.ok(!out3.text.includes('喜欢红色'), '被否证的记录不该进注入');

// ⑤ 主人消息自动写心境记录
const c4 = normalizeCard({});
ingestInboxLines(c4, [JSON.stringify({ text: '今天好开心哈哈', isOwner: true, at: new Date(now).toISOString(), kind: 'private', senderId: '1', platform: 'qq', conversationKey: 'private:1' })], {}, now);
const afAuto = (c4.records || []).find((r) => r.source === 'affect-auto');
assert.ok(afAuto, '主人消息要能自动写心境');
assert.equal(afAuto.region, 'affect');
assert.equal(afAuto.mood, '开心');
const out4 = renderLayeredPrompt(c4, { scene: 'chat', now: now + 60_000 });
assert.ok(out4.text.includes('此刻心情'), '自动心境要出现在注入');

console.log('✅ 元记忆/心境/自传体 通过');
