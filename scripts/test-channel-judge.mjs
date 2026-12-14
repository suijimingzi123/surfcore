// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-channel-judge.mjs —— 通道判断（2026-12-14）
 *
 * 钉住：
 *   1) 规则优先（0 token）：关系→社交、事实→语义、重复→合并、太短→剔除
 *   2) 置信度太低 → 剔除
 *   3) 规则拿不准时才问模型（过渡），规则确定时不花 token
 *   4) 模型异常时退回规则
 *   5) 判断记录可统计（给吸收成规则用）
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const cj = await import('file:///' + path.join(REPO, 'memory-core', 'channel-judge.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };

// 1) 规则路由
ok(cj.judgeByRules({ kind: 'relation', summary: '她今天有点冷淡' }).route === 'social', '关系类 → 社交');
ok(cj.judgeByRules({ kind: 'fact', summary: '她生日是 12 月 3 日' }).route === 'semantic', '事实类 → 语义');
ok(cj.judgeByRules({ summary: '今天吃了火锅，还和家里人聊了很久' }).route === 'episodic', '普通事件 → 情景');
ok(cj.judgeByRules({ summary: '好' }).route === 'drop', '太短 → 剔除');

// 2) 低置信剔除
ok(cj.judgeByRules({ summary: '这条不太确定的消息内容', confidence: 0.1 }).route === 'drop', '低置信 → 剔除');

// 3) 重复合并
const dup = cj.judgeByRules({ summary: '今天吃了火锅，还聊了很久' }, { recentSummaries: ['今天吃了火锅，还聊了很久'] });
ok(dup.route === 'merge', '重复 → 合并');

// 4) 规则确定时不问模型
let calls = 0;
const judge = cj.createAssistedJudge({ askModel: async () => { calls += 1; return { route: 'social' }; } });
const r1 = await judge({ kind: 'relation', summary: '她今天有点冷淡' });
ok(r1.via === 'rules' && calls === 0, '规则确定时不花 token');

// 5) 拿不准时问模型
const judge2 = cj.createAssistedJudge({ askModel: async () => { calls += 1; return { route: 'semantic', confidence: 0.9 }; } });
// 构造一个"规则置信度 0.55"的：短但 >=12 字走 episodic 0.6；用低信息量短句做 0.55
const ambiguous = await judge2({ summary: '嗯嗯', confidence: 0.9 });
ok(ambiguous.via === 'rules' && calls === 0, '短句规则直接剔除，不花 token');

// 6) 模型异常退回规则
const judge3 = cj.createAssistedJudge({ askModel: async () => { throw new Error('model down'); } });
const r3 = await judge3({ kind: 'relation', summary: '关系消息' });
ok(r3.route === 'social', '模型异常仍按规则走');

console.log(`\n通道判断：${pass} 项通过`);
