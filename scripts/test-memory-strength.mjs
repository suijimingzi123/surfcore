/**
 * test-memory-strength.mjs —— 记忆强度模型的数据审计（2026-12-12）
 *
 * 为什么有这个文件：强度模型出过的 bug 全是"用错数据"类，不是逻辑错：
 *   · 单位用小时 → S 恒为负，阈值失效
 *   · d=null 被 Number(null) 当成 0 → 全部"永不衰减"
 *   · d=999 不夹范围 → 强度算穿
 *   · 未来时间戳被当成"刚发生" → 虚高加成
 * 这些靠人眼看不出来，必须每次改完自动跑一遍。
 *
 * 跑法：node scripts/test-memory-strength.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mod = await import(`file:///${path.join(REPO, 'src', 'memory-card.js').replace(/\\/g, '/')}`);

const {
  strengthOf, decayIndexOf, hitsOf, touchMemory, promoteIfReady, retireIfStale,
  LAYER_D, normalizeMemoryCardConfig,
} = mod;

const now = Date.now();
const DAY = 86_400_000;
let checks = 0;
const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const rec = ({ ages = [], layer = 'recent', d = null, hits = null } = {}) => ({
  id: 'x',
  layer,
  d,
  pinned: false,
  hits: hits ?? ages.map((a) => new Date(now - a * DAY).toISOString()),
});

// ── ① 单位：只允许"天" ─────────────────────────────────────────
{
  // 2026-12-13：强度模型已拆到 src/memory/strength.js（模块化要求），断言改检查新文件。
// 2026-12-13：实现搬到 memory-core/ 了，静态断言跟着走（旧路径只剩转发壳）。
const src = fs.readFileSync(path.join(REPO, 'memory-core', 'strength.js'), 'utf8');
  // 精确到"年龄换算"这个用法：必须是 (now - t) / 86_400_000；不允许除以 3_600_000。
  // 注意 3_600_000 本身可能出现（例如"容忍 1 小时时钟偏差"的毫秒常量），那是毫米级容差，不是单位换算。
  ok(!/\(\s*now\s*-\s*t\s*\)\s*\/\s*3_600_000/.test(src), '年龄换算必须用天（不能除以 3_600_000）');
  ok(/\(\s*now\s*-\s*t\s*\)\s*\/\s*86_400_000/.test(src), '年龄换算必须写成 (now - t) / 86_400_000');
}

// ── ② 衰减指数取值的边界 ───────────────────────────────────────
{
  eq(decayIndexOf(rec({ ages: [1], d: null })), LAYER_D.recent, 'd=null 要回落到最近层默认值');
  eq(decayIndexOf(rec({ ages: [1], d: undefined })), LAYER_D.recent, 'd=undefined 要回落');
  eq(decayIndexOf(rec({ ages: [1], d: 0 })), 0, 'd=0 是合法的"不衰减"');
  ok(decayIndexOf(rec({ ages: [1], d: 999 })) <= 2, 'd=999 必须夹到 ≤2');
  eq(decayIndexOf(rec({ ages: [1], d: -5 })), LAYER_D.recent, '负数 d 要回落默认值');
  eq(decayIndexOf(rec({ ages: [1], layer: 'skill' })), LAYER_D.skill, 'skill 层默认指数');
  eq(decayIndexOf(rec({ ages: [1], layer: 'identity' })), 0, 'identity 层指数为 0');
}

// ── ③ 强度：基本单调性与量级 ───────────────────────────────────
{
  const ages = [0.05, 0.5, 1, 2, 5, 10, 30, 90, 365];
  let prev = Infinity;
  for (const a of ages) {
    const s = strengthOf(rec({ ages: [a] }), now);
    ok(Number.isFinite(s), `age=${a} 的强度必须是有限数`);
    ok(s <= prev + 1e-9, `age=${a} 处强度不能比更年轻的更大（单调性）`);
    prev = s;
  }
  const min = strengthOf(rec({ ages: [365] }), now);
  const max = strengthOf(rec({ ages: [0.05] }), now);
  ok(min >= -10 && max <= 10, `强度必须落在合理量级（实际 [${min.toFixed(2)}, ${max.toFixed(2)}]）`);
}

// ── ④ 双幂转折点：必须连续，且 1 天后变缓 ──────────────────────
{
  const before = strengthOf(rec({ ages: [0.999] }), now);
  const after = strengthOf(rec({ ages: [1.001] }), now);
  ok(Math.abs(before - after) < 0.01, `1 天转折点两侧必须连续（差 ${Math.abs(before - after).toFixed(4)}）`);

  const single = (a) => Math.log(Math.max(0.05, a) ** -LAYER_D.recent);
  const d10 = strengthOf(rec({ ages: [10] }), now);
  ok(d10 > single(10), '10 天时双幂应比单幂更强（因为 1 天后变缓）');
  const d30 = strengthOf(rec({ ages: [30] }), now);
  ok(d30 > single(30), '30 天时同理');
}

// ── ⑤ 脏数据：未来时间戳不能加成 ───────────────────────────────
{
  const future = rec({ hits: [new Date(now + 5 * DAY).toISOString()] });
  eq(strengthOf(future, now), 0, '未来 5 天的 hit 必须被忽略');
  const nearFuture = rec({ hits: [new Date(now + 10 * 60_000).toISOString()] });
  ok(strengthOf(nearFuture, now) > 0, '1 小时内的时钟偏差应正常计分');
  eq(strengthOf({ id: 'y', layer: 'recent', d: null, hits: [] }, now), 0, '没有 hit 时强度为 0');
  eq(strengthOf({ id: 'z', layer: 'recent', d: null, hits: ['abc'] }, now), 0, '非法时间字符串要被忽略');
}

// ── ⑥ identity 层永不衰减 ─────────────────────────────────────
{
  eq(strengthOf(rec({ ages: [365], layer: 'identity' }), now), Infinity, 'identity 层强度为 Infinity');
}

// ── ⑦ hits 上限与去重 ─────────────────────────────────────────
{
  const r = { id: 'h', layer: 'recent', d: null, hits: [] };
  for (let i = 0; i < 80; i += 1) touchMemory(r, now - (80 - i) * 1000);
  ok(r.hits.length <= 50, `hits 必须有上限（实际 ${r.hits.length}）`);
  const r2 = { id: 'h2', layer: 'recent', d: null, hits: [] };
  touchMemory(r2, now); touchMemory(r2, now);
  eq(r2.hits.length, 1, '同一时刻重复调用只记一次');
}

// ── ⑧ 晋级 / 退役的行为 ───────────────────────────────────────
{
  const weak = rec({ ages: [10] });
  eq(promoteIfReady({ records: [weak] }, {}, now), 0, '只用过 1 次不能晋级');
  const strong = rec({ ages: [20, 5, 0.5] });
  eq(promoteIfReady({ records: [strong] }, {}, now), 1, '3 次且够强应晋级');
  eq(strong.layer, 'skill', '晋级后 layer 应为 skill');
  eq(strong.d, LAYER_D.skill, '晋级后 d 应变小');

  const oldSkill = rec({ ages: [400], layer: 'skill' });
  oldSkill.d = LAYER_D.skill;
  oldSkill.lastSeenAt = new Date(now - 200 * DAY).toISOString();
  // 2026-12-12：退役阈值（90 天 / S<0.2）没有权威原文支撑，**默认关闭**。
  eq(retireIfStale({ records: [oldSkill] }, {}, now), 0, '默认不退役（阈值未经验证，不擅自降级）');
  eq(retireIfStale({ records: [oldSkill] }, { retireEnabled: true }, now), 1, '显式开启后应能退役');
  eq(oldSkill.layer, 'recent', '退役只是降回 recent，数据不删');

  const pinned = rec({ ages: [400], layer: 'skill' });
  pinned.pinned = true;
  pinned.lastSeenAt = new Date(now - 200 * DAY).toISOString();
  eq(retireIfStale({ records: [pinned] }, { retireEnabled: true }, now), 0, 'pinned 记录不参与退役');
}

// ── ⑨ 配置默认值必须等于代码里的常量 ──────────────────────────
{
  const cfg = normalizeMemoryCardConfig({});
  const expect = {
    promoteThreshold: 0.7, promoteMinHits: 3, retireAfterDays: 90, retireThreshold: 0.2,
    hitsMaxPerRecord: 50, doublePowerAfterDays: 1, lateDecayFactor: 0.5,
  };
  for (const [k, v] of Object.entries(expect)) eq(cfg[k], v, `配置默认值 ${k}`);
  eq(cfg.skillMaxRecords, 400, '配置默认值 skillMaxRecords');
  // 上限要留够"以后全开"的余地：调大时不能被夹小
  ok(normalizeMemoryCardConfig({ skillMaxRecords: 50000 }).skillMaxRecords === 50000, 'skillMaxRecords 上限要允许以后调到 50000');
  eq(normalizeMemoryCardConfig({ hitsMaxPerRecord: 999 }).hitsMaxPerRecord, 500, 'hitsMaxPerRecord 上限夹在 500');
}

// ── ⑩ hitsOf 对老数据的兜底 ───────────────────────────────────
{
  const legacy = { id: 'l', layer: 'recent', createdAt: new Date(now - 3 * DAY).toISOString(), lastSeenAt: new Date(now - 1 * DAY).toISOString() };
  const hs = hitsOf(legacy);
  eq(hs.length, 2, '没有 hits 的老记录要用 createdAt + lastSeenAt 播种');
  ok(hs.every((t) => t > 0), '播种出来的时间戳必须有效');
}

// ── ⑪ 命中记一次使用（touchMatchedSkills）────────────────────
{
  const { touchMatchedSkills } = mod;
  const mk = (id, agesDays = []) => ({
    id, layer: 'recent', d: null, pinned: false,
    hits: agesDays.map((a) => new Date(now - a * DAY).toISOString()),
  });

  eq(touchMatchedSkills({ records: [] }, []).touched, 0, '没有命中 id → 记 0 条');
  eq(touchMatchedSkills({ records: [mk('a')] }, ['nope']).touched, 0, 'id 不在卡里 → 记 0 条');

  const a = mk('a');
  const r1 = touchMatchedSkills({ records: [a] }, ['a'], { now });
  eq(r1.touched, 1, '第一次命中应记一次');
  eq(a.hits.length, 1, '记完后 hits 有 1 个');

  const r2 = touchMatchedSkills({ records: [a] }, ['a'], { now });
  eq(r2.touched, 0, '6 小时内重复命中要跳过（否则一天能刷 144 次）');
  eq(r2.skipped, 1, '跳过的要计数');

  const r3 = touchMatchedSkills({ records: [a] }, ['a'], { now: now + 7 * 3_600_000 });
  eq(r3.touched, 1, '超过 6 小时后再命中应记一次');

  // 一次命中多条
  const b = mk('b'); const c = mk('c');
  const r4 = touchMatchedSkills({ records: [b, c] }, ['b', 'c', 'b'], { now });
  eq(r4.touched, 2, '多条命中只记一次、重复 id 不重复记');

  // 上限仍生效
  const d = mk('d', Array.from({ length: 50 }, (_, i) => i + 1));
  touchMatchedSkills({ records: [d] }, ['d'], { now });
  ok(d.hits.length <= 50, `hits 不能超过 50（实际 ${d.hits.length}）`);
}

console.log(`✅ 记忆强度数据审计通过（${checks} 项断言）`);

