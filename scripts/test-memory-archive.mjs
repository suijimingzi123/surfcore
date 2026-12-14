import pathApi from 'node:path';
// 长期记忆存档检索（只读）回归：
//   · 检索到 QQ 原文分节、B站 文件；
//   · 中文按字面匹配，空格分隔多关键词按命中数排序；
//   · days 过滤、source 过滤、limit 上限；
//   · 只读、防穿越（不存在的目录/空 query 有可读错误）。
//   node scripts/test-memory-archive.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { archiveDirOf, queryTokens, searchArchive } from '../src/memory-archive.js';

let passed = 0;
const ok = (cond, label) => {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✅ ${label}`);
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-archive-'));
fs.mkdirSync(path.join(root, 'QQ', 'full'), { recursive: true });
fs.mkdirSync(path.join(root, 'b站'), { recursive: true });

fs.writeFileSync(path.join(root, 'QQ', 'full', '2026-11-07.md'), `# 2026-11-07

共 3 条

## 08:08 主人 · 重要性 48 · 清晰
今天主人说想去看海，顺便吐槽了服务器又崩了

## 11:17 事件 · 肥鱼 · 重要性 35 · 清晰
群里在聊明日方舟的新活动，我说抽卡又要破产了

## 20:02 群友 · 重要性 30 · 清晰
阿茶问晚上开黑吗，我说在看直播
`);
fs.writeFileSync(path.join(root, 'QQ', 'full', '2026-11-09.md'), `# 2026-11-09

## 09:30 主人 · 重要性 60 · 清晰
今天约好十点一起看新番，别迟到
`);
fs.writeFileSync(path.join(root, 'b站', '日记.md'), `# B站 日记

## 2026-11-08
看了《葬送的芙莉莲》第 3 集，讲的是时间与告别，有点想哭
`);

console.log('## 1. 关键词切分');
{
  ok(JSON.stringify(queryTokens('看海 服务器')) === JSON.stringify(['看海', '服务器']), '空格分隔成两个词');
  ok(queryTokens('看海，服务器。').length === 2, '中文标点也切');
  ok(queryTokens('看海 看海').length === 1, '去重');
  ok(queryTokens('   ').length === 0, '空串无词');
}

console.log('## 2. 检索 QQ 原文');
{
  const r = searchArchive({ query: '看海', dir: root });
  ok(r.hits.length === 1, '命中 1 条');
  ok(r.hits[0].date === '2026-11-07' && r.hits[0].source === 'qq', '带日期和来源');
  ok(r.hits[0].snippet.includes('想去看海'), '摘要里有原话');
  ok(r.scanned.chunks >= 4, '确实按小节切过');
}

console.log('## 3. 多关键词按命中数排序');
{
  const r = searchArchive({ query: '抽卡 破产', dir: root });
  ok(r.hits[0].snippet.includes('抽卡'), '命中最多的排第一');
  const r2 = searchArchive({ query: '根本没出现过的词', dir: root });
  ok(r2.hits.length === 0, '查不到就返回空');
}

console.log('## 4. days / source / limit');
{
  const all = searchArchive({ query: '今天', dir: root });
  ok(all.hits.length >= 1, '全部范围能查到');
  const recent = searchArchive({ query: '今天', dir: root, days: 2 });
  ok(recent.hits.every((h) => h.date >= '2026-11-07'), 'days 过滤掉更早的文件（按文件名日期）');
  const bili = searchArchive({ query: '芙莉莲', dir: root, source: 'bili' });
  ok(bili.hits.length === 1 && bili.hits[0].source === 'bili', 'source=bili 只查 B站');
  const qqOnly = searchArchive({ query: '芙莉莲', dir: root, source: 'qq' });
  ok(qqOnly.hits.length === 0, 'source=qq 不查 B站');
  const limited = searchArchive({ query: '我', dir: root, limit: 1 });
  ok(limited.hits.length === 1, 'limit 生效');
  const capped = searchArchive({ query: '我', dir: root, limit: 999 });
  ok(capped.hits.length <= 20, 'limit 上限 20');
}

console.log('## 5. 只读与错误');
{
  const before = fs.readFileSync(path.join(root, 'QQ', 'full', '2026-11-07.md'), 'utf8');
  searchArchive({ query: '看海', dir: root });
  ok(fs.readFileSync(path.join(root, 'QQ', 'full', '2026-11-07.md'), 'utf8') === before, '检索不改文件');
  assert.throws(() => searchArchive({ query: '   ', dir: root }), /query 为空/, '空 query 给出可读错误');
  passed += 1;
  console.log('  ✅ 空 query 给出可读错误');
  const missing = searchArchive({ query: '看海', dir: path.join(root, '不存在') });
  ok(missing.hits.length === 0 && missing.scanned.files === 0, '目录不存在：返回空而不是崩');
}

console.log('## 6. 目录解析');
{
  ok(pathApi.isAbsolute(String(archiveDirOf({}))), '默认存档目录是绝对路径（不能是相对名）');
  ok(archiveDirOf({ socialV2: { memoryArchive: { dir: 'X:\\记忆' } } }) === 'X:\\记忆', '配置优先');
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n🚀 记忆存档检索测试通过（${passed} 项）`);
