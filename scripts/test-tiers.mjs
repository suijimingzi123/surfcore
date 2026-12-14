// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-tiers.mjs —— 档位与 token 估算（2026-12-14 操作台）
 *
 * 钉住：
 *   1) 三档存在，默认标准
 *   2) 档位越高预算越大（不会反过来）
 *   3) 区间单调且合理（下界 < 预算 < 上界）
 *   4) token 估算 = 字数 × 0.7（整数）
 *   5) 非法档位回落到标准
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const t = await import('file:///' + path.join(REPO, 'memory-core', 'tiers.js').replace(/\\/g, '/'));

let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass += 1; console.log('  ✅ ' + name); };

ok(t.listTiers().length === 3, '三档');
ok(t.tierOf('standard').id === 'standard', '默认标准');
ok(t.tierOf('不存在').id === 'standard', '非法档位回落标准');

const saver = t.tierOf('saver').budgets.global;
const std = t.tierOf('standard').budgets.global;
const rich = t.tierOf('rich').budgets.global;
ok(saver < std && std < rich, '档位越高预算越大');

for (const id of ['saver', 'standard', 'rich']) {
  const d = t.describeTier(id);
  for (const k of ['wm', 'em', 'sm', 'pm', 'persona', 'global']) {
    const [lo, hi] = d.ranges[k];
    ok(lo < d.budgets[k] && d.budgets[k] < hi, `${id}.${k} 在区间内（${lo}<${d.budgets[k]}<${hi}）`);
  }
}

ok(t.estimateTokens(1000) === 700, 'token 估算 1000 字 = 700 tokens');
ok(t.estimateTokens(0) === 0 && t.estimateTokens(-5) === 0, '非法字数返回 0');
ok(t.describeTier('standard').estimate.formula.includes('0.7'), '给出方程/比例');

console.log(`\n档位与估算：${pass} 项通过`);
