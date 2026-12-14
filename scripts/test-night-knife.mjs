/**
 * test-night-knife.mjs —— 夜间刀的硬约束测试（2026-12-12）
 *
 * 夜间刀的全部安全性都压在一句话上：**只删不改**。
 * 这里用临时夹具把这条钉死：
 *   · 受保护记录（pinned/anchor/identity/近 3 天）一条都不能少
 *   · 活下来的记录，text 必须逐字不变
 *   · 不许新增记录
 *   · 合并时 hits 只能变多、不能变少
 *   · 文本不同的记录不能被误合并
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { execFileSync } = await import('node:child_process');

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const NODE = process.execPath;
const DAY = 86_400_000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

// 夹具：造一张卡，覆盖所有关键情形
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'night-knife-'));
const cardFile = path.join(tmp, 'memory-card.json');
const records = [
  // 1) 两条几乎一样的 → 应合并成 1 条（保留最早），hits 相加
  { id: 'dup1', text: '今天打了 0-5，还是没过，猎狗太快了', layer: 'recent', hits: [iso(now - 40 * DAY)], createdAt: iso(now - 40 * DAY) },
  { id: 'dup2', text: '今天打了 0-5 还是没过 猎狗太快了', layer: 'recent', hits: [iso(now - 10 * DAY)], createdAt: iso(now - 10 * DAY) },
  // 2) 受保护：pinned / anchor / identity / 近 3 天
  { id: 'pinned', text: '主人说别熬夜', layer: 'recent', pinned: true, hits: [], createdAt: iso(now - 100 * DAY) },
  { id: 'anchor', text: '我们的约定', layer: 'recent', anchor: true, hits: [], createdAt: iso(now - 100 * DAY) },
  { id: 'identity', text: '我是肥鱼', layer: 'identity', hits: [], createdAt: iso(now - 100 * DAY) },
  { id: 'fresh', text: '刚刚发生的事，还没到三天', layer: 'recent', hits: [iso(now - 1 * DAY)], createdAt: iso(now - 1 * DAY) },
  // 2.5) 领域保护：技能 / 情绪 / 失败——都设成"老且零 hits"，按旧规则会被标 dormant
  { id: 'skill_keep', text: '放干员要按住卡片拖到绿格再松手', layer: 'skill', hits: [], createdAt: iso(now - 200 * DAY) },
  { id: 'emotion_keep', text: '那天她哭了，我记住了这件事', layer: 'recent', tags: ['emotion'], hits: [], createdAt: iso(now - 200 * DAY) },
  { id: 'failure_keep', text: '方舟 0-5 又没过，猎狗太快了，每次都在第三波崩', layer: 'recent', hits: [], createdAt: iso(now - 200 * DAY) },
  // 3) 老且从未被引用 → dormant（不删）
  { id: 'old_cold', text: '很久以前的冷门事情，一直没人提过', layer: 'recent', hits: [], createdAt: iso(now - 60 * DAY) },
  // 4) 文本不同 → 不能合并
  { id: 'other1', text: '完全不同的话题：B站 登录过期了', layer: 'recent', hits: [iso(now - 2 * DAY)], createdAt: iso(now - 2 * DAY) },
  { id: 'other2', text: '另一个话题：方舟编队要怎么排', layer: 'recent', hits: [iso(now - 2 * DAY)], createdAt: iso(now - 2 * DAY) },
];
fs.writeFileSync(cardFile, JSON.stringify({ records }, null, 1), 'utf8');

// social 夹具（不启用 --trim-chat，应完全不动）
const socialFile = path.join(REPO, 'state', 'social-v2.json');
const socialBefore = fs.existsSync(socialFile) ? fs.readFileSync(socialFile, 'utf8') : null;

const script = path.join(REPO, 'scripts', 'night-knife.mjs');
const run = (args) => execFileSync(NODE, [script, ...args], {
  env: { ...process.env, NIGHT_KNIFE_CARD: cardFile, NIGHT_KNIFE_OUT: tmp },
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});

// 只读模式：不能改文件
{
  const before = fs.readFileSync(cardFile, 'utf8');
  run([]);
  eq(fs.readFileSync(cardFile, 'utf8'), before, '只读模式不能修改记忆卡');
}

// 真写模式
run(['--apply']);
const after = JSON.parse(fs.readFileSync(cardFile, 'utf8'));
const byId = new Map(after.records.map((r) => [r.id, r]));

// ① 受保护的一条都不能少
for (const id of ['pinned', 'anchor', 'identity', 'fresh']) {
  ok(byId.has(id), `受保护记录 ${id} 必须保留`);
}
// ② 活下来的文本逐字不变
for (const r of records) {
  const now2 = byId.get(r.id);
  if (!now2) continue;
  eq(String(now2.text), String(r.text), `记录 ${r.id} 的文本不能被改写`);
}
// ③ 不许新增
eq(after.records.length <= records.length, true, '记录数不能增加');
// ④ 重复项合并：dup1 保留、dup2 删除，hits 相加
ok(byId.has('dup1'), '合并时保留最早那条');
eq(byId.has('dup2'), false, '重复项应被删除');
if (byId.get('dup1')) {
  ok((byId.get('dup1').hits ?? []).length >= 2, '合并后 hits 不能少于原来两条之和');
}
// ⑤ 相似度不够的不能合并
ok(byId.has('other1') && byId.has('other2'), '文本不同的记录不能被合并');
// ⑥ 老的冷门记录被打 dormant 标记，但仍然在
ok(byId.has('old_cold'), '冷门记录只能标 dormant，不能删');
eq(byId.get('old_cold')?.dormant, true, '冷门记录应被标 dormant');
// ⑥.5 领域保护：技能不剪、情绪不删、失败不剪
for (const id of ['skill_keep', 'emotion_keep', 'failure_keep']) {
  ok(byId.has(id), `领域保护：${id} 不能被删`);
  eq(byId.get(id)?.dormant, undefined, `领域保护：${id} 不能被标 dormant`);
}

// ⑦ 近 3 天的不能被标 dormant
eq(byId.get('fresh')?.dormant, undefined, '近 3 天的记录不能标 dormant');
// ⑧ 没有 --trim-chat 时不能动 social
if (socialBefore !== null) {
  eq(fs.readFileSync(socialFile, 'utf8'), socialBefore, '没加 --trim-chat 时不能动聊天记录');
}
// ⑨ 产物存在
ok(fs.existsSync(path.join(tmp, 'night-replay.md')), '应生成重放文件');
ok(fs.existsSync(path.join(tmp, 'night-rehearsal.md')), '应生成排练文件');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`✅ 夜间刀约束测试通过（${checks} 项断言）`);

