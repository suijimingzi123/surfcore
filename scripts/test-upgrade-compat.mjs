// SPDX-License-Identifier: MIT
// 升级兼容（2026-12-14）：旧数据/旧目录/旧配置 + 新代码，能不能照常跑
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { normalizeCard, createEmptyCard } from '../memory-core/memory-card.js';
import { renderLayeredPrompt } from '../memory-core/memory-prompt-layered.js';
import { resolveMemoryRoot, memorySubdir, memoryRootCandidates } from '../memory-core/paths.js';
import { describeTier, listTiers, DEFAULT_TIER } from '../memory-core/tiers.js';
import { normalizeSwitches, selfCheck } from '../memory-core/knife-v2.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-upgrade-'));

// ① 旧格式卡：只有老字段，没有 region/kind/scene/domain
const HOUR = 3600_000;
const oldAt = new Date(Date.now() - HOUR).toISOString();
const oldCard = {
  version: 1,
  records: [
    { id: 'old1', text: '她喜欢紫色，而且很讨厌别人乱动她的东西', createdAt: oldAt, lastSeenAt: oldAt, hits: [oldAt] },
    { id: 'old2', text: '今天聊了方舟关卡怎么部署先锋和重装', createdAt: oldAt, lastSeenAt: oldAt },
  ],
};
const normalized = normalizeCard(oldCard);
assert.equal(normalized.records.length, 2, '旧卡记录不能丢');
assert.ok(normalized.records.every((r) => r.id && r.text), '旧记录基本字段要保住');
// 新代码读取时补 region（不要求旧卡自己带）
const prompt = renderLayeredPrompt(normalized, { now: Date.now(), scene: 'chat' });
assert.ok(prompt.text.length > 0, '旧卡也要能生成注入');
console.log('  ✅ 旧格式卡可读、可注入（' + prompt.text.length + ' 字）');

// ② 旧目录：SURFCORE_MEMORY_DIR 指到旧位置，仍按它走
const legacyRoot = path.join(tmp, '记忆库');
fs.mkdirSync(legacyRoot, { recursive: true });
fs.writeFileSync(path.join(legacyRoot, 'memory-card.json'), JSON.stringify(oldCard), 'utf8');
const prevEnv = process.env.SURFCORE_MEMORY_DIR;
process.env.SURFCORE_MEMORY_DIR = legacyRoot;
try {
  assert.equal(path.resolve(resolveMemoryRoot()), path.resolve(legacyRoot), '显式指定的旧目录必须优先');
  assert.ok(path.isAbsolute(memorySubdir('QQ')), '子目录必须是绝对路径');
  assert.ok(memoryRootCandidates().includes(legacyRoot), '候选里要包含旧目录');
} finally {
  if (prevEnv == null) delete process.env.SURFCORE_MEMORY_DIR; else process.env.SURFCORE_MEMORY_DIR = prevEnv;
}
console.log('  ✅ 旧目录兼容（显式路径优先）');

// ③ 旧配置：没有 tier/features 字段，新代码用默认值
{
  const cfg = { enabled: true, ownerQQ: '10001' }; // 典型旧版
  assert.equal(DEFAULT_TIER, 'standard');
  assert.equal(describeTier(cfg.tier || DEFAULT_TIER).id, 'standard', '旧配置没档位 → 标准');
  assert.equal(listTiers().length, 3, '三档都在');
  const sw = normalizeSwitches(cfg.features || {});
  assert.ok(Object.values(sw).every(Boolean), '旧配置没开关 → 默认全开');
  console.log('  ✅ 旧配置可读（默认档位/默认开关）');
}

// ④ 旧卡进自检：不能因为缺新字段就报错
{
  const chk = selfCheck(normalized);
  assert.equal(chk.ok, true, '旧卡不能因为缺字段被判 error：' + JSON.stringify(chk.issues));
  console.log('  ✅ 旧卡自检通过（分区会在读取时补）');
}

// ⑤ 空卡/损坏卡：不能崩
{
  assert.equal(normalizeCard(null).records.length, 0);
  assert.equal(normalizeCard({ records: 'not-array' }).records.length, 0);
  assert.equal(createEmptyCard().records.length, 0);
  console.log('  ✅ 空卡/损坏卡不崩');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('  ✅ 升级兼容通过');
