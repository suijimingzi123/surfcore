// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
/**
 * 肥鱼 ↔ 工作区 双向通道：**闸门与任务模型**（纯逻辑，方便单测）。
 *
 * 安全核心（AGENTS.md 1.7 / 本次需求第二节）：
 *   只有「主人在私聊里直接触发的那一轮」才能把任务派进工作区。
 *   闸门必须在桥接服务端硬拦，不能靠提示词自觉。
 *
 * 判定条件（全部满足才放行）：
 *   1. key === `private:<ownerQQ>`
 *   2. 会话令牌匹配（证明调用方就是这条会话）
 *   3. 本轮唤醒原因 ∈ ['private', 'poke']（主人私聊 / 拍一拍）
 *   4. 那次唤醒足够新（默认 30 分钟内，防止拿旧轮次的状态越权）
 *
 * 明确拒绝：proactiveCheck / replyCheck / bootstrap / history / timeout / backlog /
 *           proactiveChat / atMention / 任何 group:*。
 */

export const WORKSPACE_ALLOWED_REASONS = Object.freeze(['private', 'poke']);
/** 唤醒原因的保鲜期：超过就认为"这一轮"已经过去了。 */
export const WORKSPACE_REASON_TTL_MS = 30 * 60 * 1000;
/** 任务过期时间（一天）。 */
export const WORKSPACE_JOB_TTL_MS = 24 * 60 * 60 * 1000;
/** 单次任务超时（180 秒）。 */
export const WORKSPACE_JOB_TIMEOUT_MS = 180 * 1000;

const fail = (code, error, hint) => ({ ok: false, code, error, hint });

/** 主人在私聊里的会话 key。 */
export function ownerPrivateKey(ownerQQ) {
  const qq = String(ownerQQ ?? '').trim();
  return qq ? `private:${qq}` : '';
}

/**
 * 闸门。
 * @param {object} p
 * @param {string} p.key          调用方声称的会话 key
 * @param {string} p.token        调用方持有的会话令牌
 * @param {string} p.agentToken   该会话真实令牌
 * @param {string} p.ownerQQ      主人 QQ
 * @param {string} p.wakeReason   本轮唤醒原因
 * @param {number} p.wakeAt       本轮唤醒时间戳
 * @param {number} [p.now]
 * @param {number} [p.reasonTtlMs]
 */
export function gateWorkspaceCall({
  key,
  token,
  agentToken,
  ownerQQ,
  wakeReason,
  wakeAt,
  now = Date.now(),
  reasonTtlMs = WORKSPACE_REASON_TTL_MS,
} = {}) {
  const owner = String(ownerQQ ?? '').trim();
  if (!owner) return fail('WS_NO_OWNER', '没配置主人 QQ，这条通道不可用', '在设置里填主人在 QQ 号（admin.qq / ownerQQ）');

  const expected = ownerPrivateKey(owner);
  if (String(key ?? '') !== expected) {
    return fail(
      'WS_NOT_OWNER_PRIVATE',
      '这条通道只在主人的私聊里可用',
      '群聊、别人的私聊都不能派活；要派活请主人在私聊里说'
    );
  }

  if (!agentToken || String(token ?? '') !== String(agentToken)) {
    return fail('WS_BAD_TOKEN', '会话令牌不对，无法确认是你本人', '用唤醒提示里的【会话令牌】重试；没有就别试');
  }

  const reason = String(wakeReason ?? '').trim();
  if (!reason) {
    return fail('WS_NO_REASON', '不知道这一轮是谁叫你的，按安全规则不能派活', '等主人私聊你或拍一拍再试');
  }
  if (!WORKSPACE_ALLOWED_REASONS.includes(reason)) {
    return fail(
      'WS_REASON_BLOCKED',
      `这一轮不是主人直接找的你（触发原因：${reason}），不能派活`,
      '只有主人私聊你或拍一拍你的那一轮才允许；群友的话、主动冒泡、定时唤醒都不行'
    );
  }

  const at = Number(wakeAt) || 0;
  if (!at || now - at > Number(reasonTtlMs || WORKSPACE_REASON_TTL_MS)) {
    return fail('WS_REASON_STALE', '这一轮已经过去太久了，重新等主人叫你', '等主人再发一句，然后马上派活');
  }

  return { ok: true, key: expected, reason };
}

/** 新建一个任务对象。 */
export function newJob({ jobId, key, wakeReason, task, cwd = '', now = Date.now() }) {
  return {
    jobId: String(jobId),
    key: String(key),
    wakeReason: String(wakeReason ?? ''),
    task: String(task ?? ''),
    cwd: String(cwd ?? ''),
    status: 'pending',
    answer: '',
    error: '',
    createdAt: now,
    startedAt: 0,
    finishedAt: 0,
  };
}

/** 给模型看的字段（不含内部字段，答案截断防止塞爆上下文）。 */
export function publicJob(job, { maxAnswerChars = 20000 } = {}) {
  if (!job) return null;
  const answer = String(job.answer ?? '');
  return {
    jobId: job.jobId,
    status: job.status,
    answer: answer.length > maxAnswerChars ? `${answer.slice(0, maxAnswerChars)}…（已截断）` : answer,
    error: String(job.error ?? ''),
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

export function isJobExpired(job, { now = Date.now(), ttlMs = WORKSPACE_JOB_TTL_MS } = {}) {
  const at = Number(job?.finishedAt || job?.createdAt || 0);
  return Boolean(at) && now - at > Number(ttlMs);
}

/** 把异常翻译成"人话 + 下一步"。 */
export function humanJobError(error) {
  const text = String(error?.message ?? error ?? '').trim();
  if (/timeout|超时|timed out/i.test(text)) {
    return '任务超时（180 秒内没跑完）：可能卡在命令或网络上了。可以让它拆小一点重试。';
  }
  if (/not[- ]?found|session\/not-found|404/i.test(text)) {
    return '工作区会话不存在了（被清理或 DSH 重启过）：我会在下一次派活时自动重建。';
  }
  return text ? `工作区执行失败：${text}` : '工作区执行失败（没有返回原因）';
}
