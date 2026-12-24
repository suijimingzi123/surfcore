// SPDX-License-Identifier: MIT
// 前瞻记忆框架（2026-12-17）：候选判定 / 字段归一化
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { isProspectiveCandidate, planProspective, prospectiveStats, parseIntent, parseDueAt, extractProspective, dueProspective, matchEventProspective, enrichProspective, markProspectiveTriggered, setProspectiveStatus } = await import(`file:///${path.join(REPO, 'memory-core', 'prospective.js').replace(/\\/g, '/')}`);
const { renderLayeredPrompt } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);
const { normalizeCard, ingestInboxLines } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-card.js').replace(/\\/g, '/')}`);

const now = new Date().toISOString();
const rec = (text, extra = {}) => ({ id: Math.random().toString(36).slice(2), kind: 'promise', text, createdAt: now, lastSeenAt: now, ...extra });

// ① 只认 promise + 时间词；已打标/已设 status/问句/群 @ 不算
assert.equal(isProspectiveCandidate(rec('明天下午帮你看看')), true);
assert.equal(isProspectiveCandidate(rec('改天一起玩', { status: 'done' })), false);
assert.equal(isProspectiveCandidate(rec('明天帮我？')), false);
assert.equal(isProspectiveCandidate(rec('明天帮你', { tags: ['前瞻候选'] })), false);
assert.equal(isProspectiveCandidate({ kind: 'event', text: '明天发生了' }), false);

// ② planProspective 只统计 promise
const recs = [rec('明天见'), rec('普通承诺'), rec('普通事实', { kind: 'fact' })];
const plan = planProspective(recs);
assert.equal(plan.promises, 2);
assert.equal(plan.candidates.length, 1, '「明天见」应入选，非 promise 不计');

// ③ 统计字段
const st = prospectiveStats([rec('明天见'), rec('以后再说', { status: 'expired' })]);
assert.equal(st.promises, 2);
assert.equal(st.byStatus.none, 1);
assert.equal(st.byStatus.expired, 1);
assert.equal(st.withDue, 0);

// ④ 字段归一化保留 dueAt/status/remindAt
const card = normalizeCard({ records: [rec('明天提醒我', { dueAt: '2026-12-19T09:00:00+08:00', status: 'pending', remindAt: '2026-12-19T08:50:00+08:00', region: 'prospective', tags: ['待办'] })] });
const r = card.records[0];
assert.equal(r.dueAt, '2026-12-19T09:00:00+08:00');
assert.equal(r.status, 'pending');
assert.equal(r.remindAt, '2026-12-19T08:50:00+08:00');
assert.equal(r.region, 'prospective');
assert.deepEqual(r.tags, ['待办']);

// ⑤ parseIntent
assert.equal(parseIntent('如果你明天看到我，就提醒我交表').triggerType, 'event');
assert.ok(parseIntent('如果你明天看到我，就提醒我交表').triggerKey.includes('明天'));
assert.equal(parseIntent('明天记得叫我起床').triggerType, 'time');
assert.equal(parseIntent('嗯').triggerType, 'none');

// ⑥ 触发（纯检测）
const nowMs = Date.parse('2026-12-20T10:00:00+08:00');
const due = [rec('明天提醒我', { status: 'pending', triggerType: 'time', dueAt: '2026-12-19T09:00:00+08:00' }), rec('还没到', { status: 'pending', triggerType: 'time', dueAt: '2026-12-21T09:00:00+08:00' })];
assert.equal(dueProspective(due, nowMs).length, 1);
const evs = [rec('如果看到鲸鱼就提醒我', { status: 'pending', triggerType: 'event', triggerKey: '鲸鱼' })];
assert.equal(matchEventProspective(evs, '今天看到了鲸鱼').length, 1);
assert.equal(matchEventProspective(evs, '今天下雨').length, 0);
const enr = enrichProspective([rec('下次看到我就提醒我交表')]);
assert.equal(enr.length, 1);
assert.equal(enr[0].patch.triggerType, 'event');
assert.equal(enr[0].patch.triggerKey, '看到我');

// ⑦ 注入触发块：到期/线索命中才出现
const nowMs2 = Date.parse('2026-12-20T10:00:00+08:00');
const dueCard = { records: [rec('明天提醒我交表', { region: 'prospective', status: 'pending', triggerType: 'time', dueAt: '2026-12-19T09:00:00+08:00' })] };
const out1 = renderLayeredPrompt(dueCard, { scene: 'chat', now: nowMs2 });
assert.ok(out1.text.includes('交表'), '到期承诺要触发注入');
assert.equal(out1.stats.prospectiveItems, 1);
const out2 = renderLayeredPrompt(dueCard, { scene: 'chat', now: Date.parse('2026-12-18T10:00:00+08:00') });
assert.ok(!out2.text.includes('交表'), '没到期不出现');
const evCard = { records: [rec('下次看到鲸鱼就提醒我', { region: 'prospective', status: 'pending', triggerType: 'event', triggerKey: '鲸鱼' })] };
assert.ok(renderLayeredPrompt(evCard, { scene: 'chat', context: '今天海里出现了鲸鱼', now: nowMs2 }).text.includes('鲸鱼'));
assert.ok(!renderLayeredPrompt(evCard, { scene: 'chat', context: '今天下雨了', now: nowMs2 }).text.includes('提醒我'));

// ⑧ 时间解析 + 抽取 + 冷却
const nowMs3 = Date.parse('2026-12-18T10:00:00+08:00');
const dueIso = parseDueAt('明天下午三点提醒我交表', nowMs3);
assert.ok(dueIso, '要解析出时间');
const dd = new Date(dueIso);
assert.equal(dd.getDate(), 19, '应是 12-19');
assert.equal(dd.getHours(), 15, '应是下午三点(本地时区)');
assert.equal(parseDueAt('明天见', nowMs3), null, '没说几点不猜');
const ex = extractProspective('明天下午三点提醒我交表', nowMs3);
assert.ok(ex && ex.region === 'prospective' && ex.status === 'pending' && ex.dueAt, '要能抽出前瞻记录');
assert.equal(extractProspective('今天天气不错', nowMs3), null, '普通消息不收');
const cooled = [rec('明天提醒我交表', { status: 'pending', triggerType: 'time', dueAt: '2026-12-18T08:00:00+08:00', lastTriggeredAt: new Date(nowMs3 - 3600_000).toISOString() })];
assert.equal(dueProspective(cooled, nowMs3).length, 0, '刚触发过不重复');
assert.equal(dueProspective([{ ...cooled[0], lastTriggeredAt: new Date(nowMs3 - 13 * 3600_000).toISOString() }], nowMs3).length, 1, '超过冷却可以再次触发');

// ⑨ 消息流入自动抽取（ingestInboxLines）
const c2 = normalizeCard({});
const atIso = '2026-12-18T10:00:00+08:00';
ingestInboxLines(c2, [JSON.stringify({ text: '明天下午三点提醒我交表', isOwner: true, at: atIso, kind: 'private', senderId: '1', platform: 'qq', conversationKey: 'private:1' })], {}, Date.parse(atIso));
const auto = (c2.records || []).find((r) => r.source === 'prospective-auto');
assert.ok(auto, '主人消息要自动生成前瞻承诺');
assert.equal(auto.region, 'prospective');
assert.equal(auto.status, 'pending');
assert.equal(auto.triggerType, 'time');
assert.ok(auto.dueAt, '要带上 dueAt');
// 非主人消息不抽
const c3 = normalizeCard({});
ingestInboxLines(c3, [JSON.stringify({ text: '明天提醒我交表', isOwner: false, at: atIso, kind: 'group', senderId: '2', platform: 'qq', conversationKey: 'group:1' })], {}, Date.parse(atIso));
assert.ok(!(c3.records || []).some((r) => r.source === 'prospective-auto'), '非主人消息不自动建承诺');

// ⑩ 触发写回 + 完成/推迟
const wr = [rec('明天提醒我交表', { status: 'pending', triggerType: 'time', dueAt: '2026-12-18T08:00:00+08:00' })];
assert.equal(markProspectiveTriggered(wr, [wr[0].id], nowMs3), 1);
assert.ok(wr[0].lastTriggeredAt);
assert.equal(dueProspective(wr, nowMs3).length, 0, '写回后 6h 内不再触发');
assert.equal(setProspectiveStatus(wr, '交表'), 1);
assert.equal(wr[0].status, 'done');
assert.equal(setProspectiveStatus(wr, '交表', 'pending'), 1);
assert.equal(setProspectiveStatus(wr, '不存在', 'done'), 0);

console.log('✅ 前瞻记忆框架：…/自动抽取/写回/状态 通过');
