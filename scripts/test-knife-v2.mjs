// SPDX-License-Identifier: MIT
// 刀 v2（P3）：快照/回滚、预算、开关、自检、缩放
import assert from 'node:assert/strict';
import {
  snapshotCard, rollbackCard, budgetReport, normalizeSwitches, selfCheck, scaleForTier, KNIFE_V2_VERSION,
} from '../memory-core/knife-v2.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const card = {
  records: [
    { id: 'a', text: '她喜欢紫色', region: 'sm', kind: 'fact', createdAt: 'x' },
    { id: 'b', text: '今天聊了方舟', region: 'em', kind: 'chat', createdAt: 'x', hits: [1, 2] },
    { id: 'c', text: '技能：部署先放先锋', region: 'so', layer: 'skill', kind: 'skill' },
    { id: 'a', text: '重复 id 的坏记录', region: 'em' },
    { id: 'e', text: '', region: '' },
  ],
};

// ① 快照 + 回滚
{
  const snap = snapshotCard(card, { now, label: '测试' });
  assert.equal(snap.version, KNIFE_V2_VERSION);
  assert.equal(snap.count, 5);
  assert.equal(snap.records[1].hits.length, 2);
  const rb = rollbackCard({ records: [] }, snap);
  assert.equal(rb.ok, true);
  assert.equal(rb.card.records.length, 5);
  const bad = rollbackCard(card, null);
  assert.equal(bad.ok, false);
  assert.ok(bad.code && bad.hint, '失败要有 code/hint');
  console.log('  ✅ 快照/回滚（含失败路径）');
}

// ② 预算：只报告不删
{
  const rep = budgetReport(card, { tier: 'saver', now });
  assert.equal(rep.tier, 'saver');
  assert.equal(rep.count, 5);
  assert.ok(rep.byRegion.sm >= 1);
  assert.ok(Array.isArray(rep.over));
  assert.ok(rep.advice.length > 0);
  console.log('  ✅ 预算报告：' + rep.advice + ' / chars=' + rep.chars);
}

// ③ 开关：缺省全开，显式 false 才关
{
  const sw = normalizeSwitches({ memory: false, knife: true });
  assert.equal(sw.memory, false);
  assert.equal(sw.inject, true);
  assert.equal(sw.bili, true);
  console.log('  ✅ 能力开关');
}

// ④ 自检：重复 id / 空文本 / 缺分区
{
  const chk = selfCheck(card);
  assert.equal(chk.ok, false, '有重复 id 必须不通过');
  assert.ok(chk.issues.some((i) => i.code === 'records.duplicate-id'));
  assert.ok(chk.issues.some((i) => i.code === 'records.empty-text'));
  assert.ok(chk.issues.some((i) => i.code === 'records.no-region'));
  const good = selfCheck({ records: [{ id: 'x', text: '正常', region: 'em' }] });
  assert.equal(good.ok, true);
  console.log('  ✅ 自检：' + chk.issues.length + ' 个问题');
}

// ⑤ 缩放：三档预算单调递增
{
  const a = scaleForTier('saver');
  const b = scaleForTier('standard');
  const c = scaleForTier('rich');
  assert.ok(a.budgets.global < b.budgets.global && b.budgets.global < c.budgets.global);
  assert.equal(scaleForTier('不存在').tier, 'standard');
  console.log('  ✅ 缩放：' + a.budgets.global + ' < ' + b.budgets.global + ' < ' + c.budgets.global);
}

console.log('  ✅ 刀 v2 通过');
