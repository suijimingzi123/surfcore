// SPDX-License-Identifier: MIT
// 注意力显性特征「小基础能力+配方」试点（2026-12-23）
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = await import(`file:///${path.join(REPO, 'memory-core', 'salience-recipe.js').replace(/\\/g, '/')}`);

// 默认配方与旧行为一致
const s = R.scoreSalience(
  { text: '记得提醒我周五开会吗？', atSelf: true, isDirect: true, senderId: '42', keywords: ['开会'] },
  { prefs: { importantSenders: ['42'] } },
);
assert.equal(s.score, 50 + 25 + 40 + 35 + 8 + 12);
assert.deepEqual(s.reasons, ['@/引用', '直接对话', '关键词:开会', '重要的人', '提问', '待办线索']);

// 配方可裁剪 + 覆盖权重（不改代码）
assert.deepEqual(R.scoreSalience({ atSelf: true }, { recipe: ['at'] }), { score: 50, reasons: ['@/引用'] });
assert.deepEqual(R.scoreSalience({ atSelf: true }, { recipe: [{ id: 'at', weight: 7 }] }), { score: 7, reasons: ['@/引用'] });

// 安全词
assert.equal(R.scoreSalience({ text: '紧急！诈骗' }).score, 30);
// 元数据
const genes = R.listSalienceGenes();
assert.equal(genes.length, 7);
assert.ok(genes.every((g) => g.id && g.version === 1 && g.label && typeof g.weight === 'number' && g.why));

// 配方来自 prefs（外周数据），默认不受影响
const A = await import(`file:///${path.join(REPO, 'memory-core', 'attention.js').replace(/\\/g, '/')}`);
assert.equal(A.salienceOf({ text: '紧急' }).score, 30);
assert.equal(A.salienceOf({ text: '紧急' }, { salienceRecipe: ['at'] }).score, 0);
assert.equal(A.salienceOf({ text: '紧急' }, { salienceRecipe: [{ id: 'safety', weight: 99 }] }).score, 99);

console.log('✅ 显性特征基因/配方：默认行为一致/裁剪/覆盖权重/元数据/状态配方 通过');
