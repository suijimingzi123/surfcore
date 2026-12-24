// SPDX-License-Identifier: MIT
// 注意力/接收中心规则层（2026-12-19）
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const att = await import(`file:///${path.join(REPO, 'memory-core', 'attention.js').replace(/\\/g, '/')}`);
const { createAttentionState, addItem, tierOf, applyAction, prune, setPolicy, stats, salienceOf, pickInteresting, interestingScore } = att;

const now = Date.parse('2026-12-19T21:00:00+08:00');
const state = createAttentionState(now);

// ① 新消息默认重要（通知/预览），按 id 去重
let r = addItem(state, { id: 'm1', source: 'qq', channel: 'group:1', senderId: '42', text: '今天天气不错', at: now }, now);
assert.equal(r.added, true);
assert.equal(r.item.tier, 1, '默认 tier=1（提示/预览）');
assert.equal(r.item.notification, true, '默认要通知');
assert.equal(r.item.state, 'unread');
r = addItem(state, { id: 'm1', source: 'qq', channel: 'group:1', senderId: '42', text: '重复', at: now }, now);
assert.equal(r.added, false);
assert.equal(r.reason, 'duplicate', '同 id 只收一次');

// ② @ 等显性线索 → 突显分更高 → tier 2
const r2 = addItem(state, { id: 'm2', source: 'qq', channel: 'group:1', senderId: '42', text: '在吗', atSelf: true, at: now }, now);
assert.ok(r2.item.salience.score >= 45);
assert.equal(r2.item.tier, 2, '@ 直接提两级');

// ③ 静默/屏蔽策略：静默 → tier 0；安全类源不可静默
setPolicy(state, { scope: 'channel', value: 'group:1', level: 'silent' });
assert.equal(tierOf(state.items.find((x) => x.id === 'm1'), state), 0, '静默后为 0（只看存档）');
setPolicy(state, { scope: 'source', value: 'system-safety', level: 'silent' });
const r3 = addItem(state, { id: 'm3', source: 'system-safety', channel: 'sys', senderId: 'sys', text: '安全提醒：疑似诈骗', at: now }, now);
assert.equal(r3.item.safety, true);
const lvl3 = (await import(`file:///${path.join(REPO, 'memory-core', 'attention.js').replace(/\\/g, '/')}`)).policyLevelOf(r3.item, state);
assert.equal(lvl3, 'important', '安全类不能被静默');

// ④ 她的动作：open → 深看档；reply → 兴趣上升
setPolicy(state, { scope: 'channel', value: 'group:1', level: 'notify' });
applyAction(state, 'm1', 'open', { now });
assert.equal(state.items.find((x) => x.id === 'm1').tier, 3);
const before = state.items.find((x) => x.id === 'm1').interest;
applyAction(state, 'm1', 'reply', { now });
assert.ok(state.items.find((x) => x.id === 'm1').interest > before);
applyAction(state, 'm2', 'ignore', { now });
assert.equal(state.items.find((x) => x.id === 'm2').state, 'dismissed');

// ⑤ 关键词静默
const kw = state; setPolicy(kw, { scope: 'keyword', value: '广告', level: 'silent' });
const r4 = addItem(state, { id: 'm4', source: 'qq', channel: 'group:2', senderId: '9', text: '这是广告', at: now }, now);
assert.equal(tierOf(r4.item, state), 0);

// ⑥ 保留：3 天完整 → 7 天折叠 → 超 7 天清理；tier>=2 可留 30 天
const old1 = addItem(state, { id: 'old1', source: 'qq', channel: 'c', senderId: '1', text: '4天前', at: now - 4 * 86400000 }, now);
const old2 = addItem(state, { id: 'old2', source: 'qq', channel: 'c', senderId: '1', text: '8天前', at: now - 8 * 86400000 }, now);
const old3 = addItem(state, { id: 'old3', source: 'qq', channel: 'c', senderId: '1', text: '20天前重要的', atSelf: true, at: now - 20 * 86400000 }, now);
old3.item.tier = Math.max(old3.item.tier, 2);
const p = prune(state, now);
assert.ok(state.items.find((x) => x.id === 'old1').folded === true, '4 天 → 折叠');
assert.ok(!state.items.some((x) => x.id === 'old2'), '8 天 → 清理');
assert.ok(state.items.some((x) => x.id === 'old3'), '重要的 20 天还留');

// ⑦ 注入给她的“锁屏预览”
const { renderLayeredPrompt } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);
const out = renderLayeredPrompt({ records: [] }, { scene: 'chat', now, attentionItems: [{ id: 'm1', channel: 'group:1', senderName: '测试', text: '有人在群里叫你' }] });
assert.ok(out.text.includes('接收箱（未读提示'), '注入里要有接收箱预览');
assert.ok(out.text.includes('有人在群里叫你'));

// ⑧ 捡漏版（v0）：她从过回复过的内容词 → 相关消息排前
const s2 = createAttentionState(now);
addItem(s2, { id: 'a1', source: 'qq', channel: 'g', senderId: '1', text: '方舟这个关卡好难打', at: now }, now);
applyAction(s2, 'a1', 'reply', { now });
addItem(s2, { id: 'a2', source: 'qq', channel: 'g', senderId: '2', text: '今天吃了米饭', at: now }, now);
addItem(s2, { id: 'a3', source: 'qq', channel: 'g', senderId: '3', text: '方舟的干员怎么部署', at: now }, now);
const picks = pickInteresting(s2, { limit: 2 });
assert.equal(picks[0].id, 'a3', '与她回复过的“方舟/关卡”相关的应排最前');

// ⑨ 阈值/捡漏权重可由 prefs 配置（默认不变）
const st3 = createAttentionState(now);
addItem(st3, { id: 's1', source: 'qq', channel: 'c', senderId: '1', text: '紧急', at: now }, now);
const sItem = st3.items[0];
assert.equal(tierOf(sItem, st3), 1, '默认阈值 45 → 分数 30 为 tier1');
st3.prefs.tierThreshold = 20;
assert.equal(tierOf(sItem, st3), 2, '阈值降到 20 → tier2');
st3.prefs.tierThreshold = 100;
assert.equal(tierOf(sItem, st3), 1, '阈值升到 100 → tier1');

const st4 = createAttentionState(now);
addItem(st4, { id: 'p1', source: 'qq', channel: 'c', senderId: '1', text: '方舟这个关卡好难打', at: now }, now);
applyAction(st4, 'p1', 'reply', { now });
const cand = addItem(st4, { id: 'p2', source: 'qq', channel: 'c', senderId: '2', text: '方舟的干员怎么部署', at: now }, now).item;
const scoreDefault = interestingScore(cand, st4).score;
st4.prefs.subconsciousWeights = { interest: 0, repliedSender: 0 };
const scoreOff = interestingScore(cand, st4).score;
assert.equal(scoreOff, salienceOf(cand, st4.prefs).score, '兴趣权重 0 时只剩显性分');
assert.ok(scoreDefault > scoreOff, '默认权重应带来兴趣加分');

console.log('✅ 注意力规则层：默认重要/去重/突显/策略/动作/安全不可静默/保留/注入预览/捡漏/阈值与权重配置 通过', JSON.stringify(stats(state)));
