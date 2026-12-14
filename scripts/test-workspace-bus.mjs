// 工作区通道闸门回归（纯逻辑，不联网、不碰真实 state）：
//   · 8 条闸门用例：4 条拒绝路径（不是主人私聊 / 令牌不对 / 唤醒原因不在白名单 / 原因过期）
//   · 2 条放行（private / poke）+ 任务模型（创建/序列化/过期/人话错误）
//   node scripts/test-workspace-bus.mjs
import assert from 'node:assert/strict';
import {
  WORKSPACE_ALLOWED_REASONS, WORKSPACE_REASON_TTL_MS, WORKSPACE_JOB_TTL_MS,
  gateWorkspaceCall, humanJobError, isJobExpired, newJob, ownerPrivateKey, publicJob,
} from '../src/workspace-bus.js';

let passed = 0;
const ok = (cond, label) => {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✅ ${label}`);
};

const OWNER = '100001';
const NOW = 1794300000000;
const base = {
  key: `private:${OWNER}`,
  token: 'tok-abc',
  agentToken: 'tok-abc',
  ownerQQ: OWNER,
  wakeReason: 'private',
  wakeAt: NOW - 60_000,
  now: NOW,
};

console.log('## 1. 拒绝路径（安全核心）');
{
  const r = gateWorkspaceCall({ ...base, ownerQQ: '' });
  ok(r.ok === false && r.code === 'WS_NO_OWNER', '没配主人 QQ → WS_NO_OWNER');
  ok(Boolean(r.hint), '拒绝时带 hint（AGENTS 1.7）');

  const g = gateWorkspaceCall({ ...base, key: 'group:123456789' });
  ok(g.code === 'WS_NOT_OWNER_PRIVATE', '群聊 → WS_NOT_OWNER_PRIVATE');

  const o = gateWorkspaceCall({ ...base, key: 'private:999999' });
  ok(o.code === 'WS_NOT_OWNER_PRIVATE', '别人的私聊 → WS_NOT_OWNER_PRIVATE');

  const t = gateWorkspaceCall({ ...base, token: 'wrong' });
  ok(t.code === 'WS_BAD_TOKEN', '令牌不对 → WS_BAD_TOKEN');

  const nr = gateWorkspaceCall({ ...base, wakeReason: '' });
  ok(nr.code === 'WS_NO_REASON', '没有唤醒原因 → WS_NO_REASON');

  const pc = gateWorkspaceCall({ ...base, wakeReason: 'proactiveCheck' });
  ok(pc.code === 'WS_REASON_BLOCKED', '主动冒泡 → WS_REASON_BLOCKED');

  const hist = gateWorkspaceCall({ ...base, wakeReason: 'history' });
  ok(hist.code === 'WS_REASON_BLOCKED', '上线补历史 → WS_REASON_BLOCKED');

  const stale = gateWorkspaceCall({ ...base, wakeAt: NOW - 31 * 60 * 1000 });
  ok(stale.code === 'WS_REASON_STALE', '30 分钟前的唤醒 → WS_REASON_STALE');
}

console.log('## 2. 放行路径');
{
  const p = gateWorkspaceCall(base);
  ok(p.ok === true && p.reason === 'private', '主人私聊 + private → 放行');

  const poke = gateWorkspaceCall({ ...base, wakeReason: 'poke' });
  ok(poke.ok === true && poke.reason === 'poke', '拍一拍 + poke → 放行');

  ok(WORKSPACE_ALLOWED_REASONS.join(',') === 'private,poke', '白名单只有 private/poke');
}

console.log('## 3. 任务模型');
{
  const job = newJob({ jobId: 'j-1', key: `private:${OWNER}`, wakeReason: 'private', task: '改个 bug', now: NOW });
  ok(job.status === 'pending' && job.answer === '' && job.error === '', '新任务初始为 pending');

  const pub = publicJob({ ...job, status: 'done', answer: 'x'.repeat(30) }, { maxAnswerChars: 10 });
  ok(pub.answer.includes('已截断'), '超长答案截断并标注');

  ok(isJobExpired({ ...job, finishedAt: NOW - WORKSPACE_JOB_TTL_MS - 1000 }, { now: NOW }) === true, '超过 24h 判过期');
  ok(isJobExpired({ ...job, finishedAt: NOW - 1000 }, { now: NOW }) === false, '刚完成不过期');
  ok(WORKSPACE_REASON_TTL_MS === 30 * 60 * 1000, '唤醒原因保鲜期 30 分钟');

  ok(humanJobError(new Error('等待学习会话 turn 超时(180000ms)')).includes('超时'), '超时错误翻成人话');
  ok(humanJobError(new Error('session/not-found')).includes('重建'), '会话不存在翻成人话');
}

console.log(`\n🚀 工作区通道闸门测试通过（${passed} 项）`);
