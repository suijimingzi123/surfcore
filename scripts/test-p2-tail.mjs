// SPDX-License-Identifier: MIT
// P2 收尾三项（2026-12-14）：语义/承诺不进休眠、注入软上限、承诺误判收紧
import assert from 'node:assert/strict';
import { markDormant } from '../memory-core/knife.js';
import { renderLayeredPrompt } from '../memory-core/memory-prompt-layered.js';
import { createEmptyCard, addMemoryRecord, normalizeCard } from '../memory-core/memory-card.js';

const DAY = 86_400_000;
const now = Date.now();
const old = new Date(now - 40 * DAY).toISOString();

// ① sm / pm 不进休眠（长期事实不该被标 dormant）
{
  const records = [
    { id: '1', text: '她生日是 3 月 5 日', region: 'sm', createdAt: old, lastSeenAt: old },
    { id: '2', text: '答应下次带她去看海', region: 'pm', createdAt: old, lastSeenAt: old },
    { id: '3', text: '今天聊了会儿天', region: 'em', createdAt: old, lastSeenAt: old },
  ];
  const dormant = markDormant(records, { now });
  assert.equal(dormant.includes('1'), false, 'sm 不能被标休眠');
  assert.equal(dormant.includes('2'), false, 'pm 不能被标休眠');
  assert.equal(dormant.includes('3'), true, '普通情绪记忆该被标休眠');
  console.log('  ✅ 休眠跳过 sm/pm');
}

// ② 注入软上限：超过 maxChars*1.5 才裁
{
  const many = Array.from({ length: 60 }, (_, i) => ({
    id: 'r' + i,
    text: '这是第 ' + i + ' 条比较长的记忆内容，用来把注入撑大一些。',
    region: 'em',
    kind: 'chat',
    createdAt: new Date(now - i * 60000).toISOString(),
    lastSeenAt: new Date(now - i * 60000).toISOString(),
    hits: [now - i * 60000],
  }));
  const out = renderLayeredPrompt({ records: many }, { now, scene: 'chat', limits: { maxChars: 600 } });
  assert.ok(out.text.length <= 600 * 1.5, '注入不能超过软上限：' + out.text.length);
  assert.ok(out.text.length > 0, '不能裁成空');
  console.log('  ✅ 注入软上限 ' + out.text.length + ' ≤ 900');
}

// ③ 承诺误判："我会成为别人的老公哦" 不算承诺
{
  const card1 = createEmptyCard(now);
  const bad = addMemoryRecord(card1, { text: '我会成为别人的老公哦', scope: 'qq' }, {}, now);
  const badRec = (card1.records || []).find((r) => r.text === '我会成为别人的老公哦') || bad;
  assert.notEqual(badRec.kind, 'promise', '自我描述不能算承诺');
  const card2 = createEmptyCard(now);
  addMemoryRecord(card2, { text: '答应你下次带你去吃火锅', scope: 'qq' }, {}, now);
  const goodRec = (card2.records || []).find((r) => r.text === '答应你下次带你去吃火锅') || {};
  assert.equal(goodRec.kind, 'promise', '明确的答应要算承诺');
  console.log('  ✅ 承诺判定收紧：' + badRec.kind + ' / ' + goodRec.kind);
}

// ④ normalizeCard 自动补 region（防任何写入路径把它洗掉）
{
  const n = normalizeCard({ version: 1, records: [{ id: 'x', text: '今天聊了方舟关卡怎么部署', createdAt: new Date().toISOString() }] });
  assert.ok(['wm', 'em', 'sm', 'pm', 'so'].includes(n.records[0].region), '缺 region 时必须补算，实际=' + n.records[0].region);
  console.log('  ✅ normalizeCard 自动补 region: ' + n.records[0].region);
}

console.log('  ✅ P2 收尾三项通过');
