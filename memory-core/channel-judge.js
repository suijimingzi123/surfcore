// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * channel-judge.js —— 通道判断：剔除 / 结合 / 去向（2026-12-14）
 *
 * 主人要求：**连信息传输过程中的判断也交给刀**（获取什么信息、传输中怎么剔除和结合）。
 * 但这是硬骨头，所以现阶段让步：
 *   · 先跑规则（0 token，刀的做法）
 *   · 规则拿不准（置信度 0.3~0.6）时，允许**花 token 问模型**（过渡）
 *   · 每次模型判断都记录，后续吸收成规则（案例积累）
 *
 * 这就是"先用别的东西辅助模拟，后面慢慢优化或吸收掉"。
 */

import { similarity } from './knife.js';

export const ROUTES = ['social', 'semantic', 'episodic', 'drop', 'merge'];

/** 规则判断（0 token）。 */
export function judgeByRules(message, options = {}) {
  const msg = message ?? {};
  const confidence = Number(msg.confidence);
  const kind = String(msg.kind ?? '').toLowerCase();
  const summary = String(msg.summary ?? '');
  const recent = Array.isArray(options.recentSummaries) ? options.recentSummaries : [];

  // 1) 置信度太低：剔除
  if (Number.isFinite(confidence) && confidence < 0.3) {
    return { route: 'drop', reason: '置信度太低（<0.3）', confidence: 0.8, via: 'rules' };
  }

  // 2) 关系类 → 社交分区
  if (kind === 'relation' || kind === 'social') {
    return { route: 'social', reason: '关系类消息', confidence: 0.85, via: 'rules' };
  }

  // 3) 事实/承诺类 → 语义分区（仍要过 region 的硬句式判定才常驻）
  if (kind === 'fact' || kind === 'promise') {
    return { route: 'semantic', reason: '事实/承诺类', confidence: 0.8, via: 'rules' };
  }

  // 4) 和已有摘要高度重复 → 合并（不重复占位）
  for (const prev of recent) {
    if (similarity(summary, String(prev ?? '')) >= 0.8) {
      return { route: 'merge', reason: '与已有摘要高度重复', confidence: 0.8, via: 'rules' };
    }
  }

  // 5) 其余 → 情景记忆（按时间衰减）
  if (summary.length >= 12) {
    return { route: 'episodic', reason: '普通事件', confidence: 0.6, via: 'rules' };
  }

  // 短句/无信息量：规则很确定（不需要花 token 问模型）
  return { route: 'drop', reason: '太短，无信息量', confidence: 0.7, via: 'rules' };
}

/**
 * 带辅助的判断：规则拿不准时才问模型。
 * @param {{askModel: (message:object)=>{route:string,confidence?:number}|Promise<any>}} options
 */
export function createAssistedJudge(options = {}) {
  const askModel = options.askModel;
  const decisions = [];

  return async function judge(message, ctx = {}) {
    const ruled = judgeByRules(message, ctx);
    // 规则很确定 → 不花 token
    if (ruled.confidence >= 0.6) {
      decisions.push({ at: Date.now(), route: ruled.route, via: 'rules', reason: ruled.reason });
      return ruled;
    }
    if (typeof askModel !== 'function') {
      decisions.push({ at: Date.now(), route: ruled.route, via: 'rules(fallback)', reason: ruled.reason });
      return ruled;
    }
    try {
      const asked = await askModel(message);
      const route = ROUTES.includes(asked?.route) ? asked.route : ruled.route;
      const result = {
        route,
        reason: '规则拿不准，已辅助判断（待吸收成规则）',
        confidence: Number.isFinite(Number(asked?.confidence)) ? Number(asked.confidence) : 0.6,
        via: 'model-assisted',
      };
      decisions.push({ at: Date.now(), route: result.route, via: 'model-assisted', reason: result.reason });
      return result;
    } catch (error) {
      decisions.push({ at: Date.now(), route: ruled.route, via: 'rules(exception)', reason: String(error?.message ?? error) });
      return ruled;
    }
  };
}

/** 判断记录（给"吸收成规则"用）。 */
export function judgeHistory(decisions = []) {
  const byVia = {};
  for (const d of decisions) byVia[d.via] = (byVia[d.via] ?? 0) + 1;
  return { total: decisions.length, byVia };
}
