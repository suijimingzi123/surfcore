// SPDX-License-Identifier: MIT
// 教训记忆（lessons）——2026-12-19
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { detectLesson, extractLesson, matchLessons } = await import(`file:///${path.join(REPO, 'memory-core', 'lessons.js').replace(/\\/g, '/')}`);
const { normalizeCard, ingestInboxLines } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-card.js').replace(/\\/g, '/')}`);
const { renderLayeredPrompt } = await import(`file:///${path.join(REPO, 'memory-core', 'memory-prompt-layered.js').replace(/\\/g, '/')}`);

const text = '群里说错了话，下次先想想再开口';
const d = detectLesson(text);
assert.ok(d, '要识别出教训');
assert.ok(d.cause.length && d.fix.length);
assert.equal(d.scene, 'chat');
assert.equal(detectLesson('今天天气不错'), null, '普通消息不算教训');

const ex = extractLesson(text);
assert.equal(ex.region, 'lessons');
assert.deepEqual(ex.tags.slice(0, 1), ['教训']);

const c = normalizeCard({});
ingestInboxLines(c, [JSON.stringify({ text, isOwner: true, at: '2026-12-19T10:00:00+08:00', kind: 'private', senderId: '1', platform: 'qq', conversationKey: 'private:1' })], {}, Date.parse('2026-12-19T10:00:00+08:00'));
const rec = (c.records || []).find((r) => r.source === 'lesson-auto');
assert.ok(rec, 'ingest 要自动建教训记录');
assert.equal(rec.region, 'lessons');
assert.equal(rec.lessonScene, 'chat');
assert.ok(rec.cause && rec.fix);

const matched = matchLessons(c.records, { scene: 'chat' });
assert.ok(matched.length >= 1, 'scene=chat 应命中');
assert.equal(matchLessons(c.records, { scene: 'game' }).length, 0, 'game 场景不应命中 chat 教训');

const out = renderLayeredPrompt(c, { scene: 'chat', context: '', now: Date.parse('2026-12-19T10:05:00+08:00') });
assert.ok(out.text.includes('踩过的坑'), '注入里要出现教训块');
assert.equal(out.stats.lessonItems, matched.length);

// chat 场景也能命中 tool 教训（scene 只有 game/chat/bili）
const toolLesson = { id: 't1', region: 'lessons', text: '报错了，下次先看日志', cause: '报错了', fix: '下次先看日志', lessonScene: 'tool', importance: 65, tags: ['教训'] };
assert.equal(matchLessons([toolLesson], { scene: 'chat' }).length, 1, 'chat 也能命中 tool 教训');
assert.equal(matchLessons([toolLesson], { scene: 'game' }).length, 0);

console.log('✅ 教训记忆：识别/抽取/ingest/匹配/注入 通过');
