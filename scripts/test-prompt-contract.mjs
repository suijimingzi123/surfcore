/**
 * test-prompt-contract.mjs —— 注入产物的契约测试（2026-12-12）
 *
 * 钉住那次事故：**只验 promptQq 是不够的**，桥接按会话 key 读 blocks[key]。
 * 这里用临时目录造各种坏情况，确保校验器能真的报出来。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { verifyPromptArtifacts, LAYERED_MARK } = await import(`file:///${path.join(REPO, 'src', 'prompt-contract.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-contract-'));
const mkdir = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };
const layered = `（记忆按"${LAYERED_MARK}"给）\n\n## 我会的本事\n- 放干员`;
const legacy = '# 记忆卡\n\n## 初次相遇（和主人）\n- 2026-10-30 ...（很长很长的老块）';

// ① 目录不存在
{
  const r = verifyPromptArtifacts({ dir: path.join(tmp, 'nope') });
  eq(r.ok, false, '目录不存在应判失败');
  ok(r.issues.length > 0, '要给出原因');
}

// ② 只有全局块、没有会话块（桥接会回退全局块 → 允许）
{
  const d = mkdir('only-global');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  const r = verifyPromptArtifacts({ dir: d });
  eq(r.ok, true, '只有全局分层块应通过');
  eq(r.stats.blockCount, -1, '没有会话块文件时标记为 -1');
}

// ③ 全局块空了 → 等于她没记忆
{
  const d = mkdir('empty-global');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), '   ', 'utf8');
  const r = verifyPromptArtifacts({ dir: d });
  eq(r.ok, false, '全局块为空要判失败');
}

// ④ **事故复现**：全局是分层、但会话块还是老的长块
{
  const d = mkdir('legacy-blocks');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq-groups.json'),
    JSON.stringify({ version: 1, blocks: { 'private:1': legacy } }), 'utf8');
  const r = verifyPromptArtifacts({ dir: d });
  eq(r.ok, false, '会话块是老格式时必须报错（这正是 12-12 踩的坑）');
  ok(r.issues.some((x) => x.includes('不是分层格式')), '错误信息要说清是格式问题');
}

// ⑤ 会话块太长
{
  const d = mkdir('too-long');
  const long = `${layered}${'啊'.repeat(600)}`;
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq-groups.json'),
    JSON.stringify({ blocks: { 'group:1': long } }), 'utf8');
  const r = verifyPromptArtifacts({ dir: d, maxChars: 400 });
  eq(r.ok, false, '超长会话块要报错');
  ok(r.issues.some((x) => x.includes('太长')), '错误信息要说清是长度问题');
}

// ⑥ 会话块为空
{
  const d = mkdir('empty-block');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq-groups.json'),
    JSON.stringify({ blocks: { 'group:1': '' } }), 'utf8');
  const r = verifyPromptArtifacts({ dir: d });
  eq(r.ok, false, '空会话块（会让她"失忆"）必须报错');
}

// ⑦ 会话块文件坏 JSON
{
  const d = mkdir('bad-json');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq-groups.json'), '{不是JSON', 'utf8');
  const r = verifyPromptArtifacts({ dir: d });
  eq(r.ok, false, '坏 JSON 要报错');
}

// ⑧ 正常情况：全局 + 多个会话块都是分层
{
  const d = mkdir('good');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq.md'), layered, 'utf8');
  fs.writeFileSync(path.join(d, 'memory-card-prompt-qq-groups.json'),
    JSON.stringify({ blocks: { 'private:1': layered, 'group:2': layered } }), 'utf8');
  const r = verifyPromptArtifacts({ dir: d, maxChars: 400 });
  eq(r.ok, true, '全局+会话块都分层时应通过');
  eq(r.stats.blockCount, 2, '统计到 2 个会话块');
  ok(r.stats.promptChars > 0 && r.stats.blockMaxChars > 0, '统计要有字数');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`✅ 注入契约测试通过（${checks} 项断言）`);
