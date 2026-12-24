// SPDX-License-Identifier: MIT
// lessons / prospective 匹配配方默认值测试（2026-12-23）
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lessons = await import(`file:///${path.join(REPO, 'memory-core', 'lessons.js').replace(/\\/g, '/')}`);
const prospective = await import(`file:///${path.join(REPO, 'memory-core', 'prospective.js').replace(/\\/g, '/')}`);

// lessons 默认与覆盖
const rec = { region: 'lessons', importance: 10, lessonScene: 'game', triggerKey: '方舟', dormant: false };
assert.equal(lessons.matchLessons([rec], { scene: 'game' }).length, 1, '默认 sceneBonus 100 → 命中');
assert.equal(lessons.matchLessons([rec], { scene: 'game', recipe: { sceneBonus: 0 } }).length, 0, 'sceneBonus 0 → 10 < 80 不命中');
assert.equal(lessons.matchLessons([rec], { context: '方舟' }).length, 1, '默认 triggerBonus 80 → 命中');
assert.equal(lessons.matchLessons([rec], { context: '方舟', recipe: { triggerBonus: 5 } }).length, 0, 'triggerBonus 5 → 不命中');
const many = [1, 2, 3].map((i) => ({ region: 'lessons', importance: 200, triggerKey: 'x' + i, dormant: false }));
assert.equal(lessons.matchLessons(many, { context: 'x1' }).length, 2, '默认最多 2 条');
assert.equal(lessons.matchLessons(many, { context: 'x1', recipe: { limit: 1 } }).length, 1);

// prospective 默认与覆盖
assert.equal(prospective.parseIntent('').confidence, 0);
const t = prospective.parseIntent('明天提醒我', Date.now());
assert.equal(t.triggerType, 'time');
assert.equal(t.confidence, 0.4);
const t2 = prospective.parseIntent('明天提醒我', Date.now(), { time: 0.9 });
assert.equal(t2.confidence, 0.9);

console.log('✅ 教训/前瞻配方：默认值保持、可覆盖 sceneBonus/triggerBonus/limit/time 通过');
