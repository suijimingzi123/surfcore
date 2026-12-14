/**
 * test-library.mjs —— 大库 + 连接的行为测试（2026-12-13）
 *
 * 这个模块决定"她怎么把两件事联系起来"，错了会串味，所以边界要钉死：
 *   · 不同来源（lane）写进同一个库，不隔离
 *   · 边的三路来源各自生效，且权重可叠加
 *   · 时间窗口外的不能连、关键词不够的不能连
 *   · 走图不会越界、不会死循环
 *   · 兴趣（hubs）来自连接密度，不是人为指定
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const lib = await import(`file:///${path.join(REPO, 'src', 'library.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-'));
const opts = { dir };
const T0 = Date.parse('2026-12-13T10:00:00+08:00');
const at = (min) => new Date(T0 + min * 60_000).toISOString();

// ① 一个库：不同 lane 都写进同一个文件
{
  const a = lib.appendEntry({ at: at(0), lane: 'game', text: '方舟 0-5 又输了，猎狗太快' }, opts);
  const b = lib.appendEntry({ at: at(1), lane: 'bili', text: 'B站 看了个剪辑，讲猎狗的纪录片' }, opts);
  const all = lib.readEntries(opts);
  eq(all.length, 2, '两个来源都在同一个库里');
  ok(a.id !== b.id, 'id 不能重复');
  eq(all[0].lane, 'game', 'lane 只是标签，记录里保留');
}

// ② 坏行跳过
{
  fs.appendFileSync(path.join(dir, 'library.jsonl'), '{坏JSON\n\n', 'utf8');
  eq(lib.readEntries(opts).length, 2, '坏行要被跳过');
}

// ③ 关键词抽取（纯规则）
{
  const kw = lib.keywordsOf('方舟 0-5 猎狗太快了');
  ok(kw.includes('猎狗'), '中文 2-gram 要能提出"猎狗"');
  ok(lib.keywordsOf('Python asyncio').some((k) => k.includes('python')), '英文整词要保留');
  eq(lib.keywordsOf('').length, 0, '空文本没关键词');
}

// ④ 边：同时段同 lane 连得上，跨窗口连不上
{
  const records = [
    { id: 'g1', lane: 'game', at: at(0), text: '打方舟第一局' },
    { id: 'g2', lane: 'game', at: at(3), text: '打方舟第二局' },      // 3 分钟内 → 连
    { id: 'g3', lane: 'game', at: at(30), text: '打方舟第十局' },     // 30 分钟后 → 不连
    { id: 'b1', lane: 'bili', at: at(1), text: '看B站视频' },          // 不同 lane 且无共同词 → 不连
  ];
  const edges = lib.buildEdges(records, { windowMs: 5 * 60_000, minWeight: 1 });
  const has = (x, y) => edges.some((e) => (e.a === x && e.b === y) || (e.a === y && e.b === x));
  ok(has('g1', 'g2'), '同时段同来源要连');
  eq(has('g2', 'g3'), false, '超出时间窗口不能连');
  eq(has('g1', 'b1'), false, '不同来源且无共同关键词不能连');
}

// ⑤ 边：关键词只能在时间窗口内跨来源连接
{
  const inWindow = [
    { id: 'y1', lane: 'game', at: at(0), text: '今天打方舟猎狗奔跑太快了总是漏掉一路' },
    { id: 'y2', lane: 'bili', at: at(1), text: '纪录片里讲猎狗奔跑速度到底有多快' },   // 同窗口、不同来源、共同 2-gram 够
  ];
  // 2026-12-13：关键词那条路默认关闭（真实数据上不可靠）
  eq(lib.buildEdges(inWindow, { windowMs: 5 * 60_000, minWeight: 1.5 }).length, 0, '关键词默认关闭 → 不连');
  const e1 = lib.buildEdges(inWindow, { windowMs: 5 * 60_000, minWeight: 1.5, useKeywords: true });
  eq(e1.length, 1, '显式开启关键词时，同窗口内应连一条');

  const farApart = [
    { id: 'y3', lane: 'game', at: at(0), text: '猎狗奔跑太快了，总是漏' },
    { id: 'y4', lane: 'bili', at: at(600), text: '纪录片讲猎狗奔跑速度' },  // 隔 10 小时
  ];
  eq(lib.buildEdges(farApart, { windowMs: 5 * 60_000, minWeight: 1.5 }).length, 0,
    '措辞相似但隔太久 → 不能靠关键词连（跨时间只允许 refs）');
}

// ⑥ 边：同一引用对象权重更高
{
  const records = [
    { id: 'r1', lane: 'game', at: at(0), text: '甲', refs: ['BV1xx'] },
    { id: 'r2', lane: 'bili', at: at(900), text: '乙', refs: ['BV1xx'] },
  ];
  const edges = lib.buildEdges(records, { windowMs: 60_000, minWeight: 2 });
  eq(edges.length, 1, '同引用应连边');
  eq(edges[0].weight, 2, '同引用权重为 2');
}

// ⑦ 走图：不越界、不死循环
{
  // 无环树：n1–n2–{n3,n4}；这样"几跳"才可断言
  const edges = [
    { a: 'n1', b: 'n2', weight: 3 },
    { a: 'n2', b: 'n3', weight: 2 },
    { a: 'n2', b: 'n4', weight: 1 },
  ];
  eq(lib.walk(edges, 'n1', { hops: 1, limit: 10 }).length, 2, '一跳只到 n1、n2');
  eq(lib.walk(edges, 'n1', { hops: 2, limit: 10 }).length, 4, '两跳能到全部四个');
  eq(lib.walk(edges, 'n1', { hops: 99, limit: 2 }).length, 2, 'limit 必须生效');
  // 有环也不能死循环
  const cyc = [{ a: 'c1', b: 'c2', weight: 1 }, { a: 'c2', b: 'c1', weight: 1 }];
  eq(lib.walk(cyc, 'c1', { hops: 99, limit: 10 }).length, 2, '有环时不能死循环、不能重复计数');
}

// ⑧ 兴趣：hubs 来自连接密度
{
  const records = [
    { id: 'h1', lane: 'game', at: at(0), text: '方舟部署这件事', tags: ['方舟', '部署'] },
    { id: 'h2', lane: 'skill', at: at(900), text: '点卡片上半截的细节', tags: ['方舟', '部署'] },
    { id: 'h3', lane: 'bili', at: at(1900), text: '看了个方舟相关视频', tags: ['方舟'] },
    { id: 'z1', lane: 'qq', at: at(500), text: '孤零零的一条没人搭话' },
  ];
  const edges = lib.buildLabelEdges(records, { minWeight: 1 });
  const top = lib.hubs(edges, records, { topN: 3 });
  ok(top.length > 0, 'hubs 要有结果');
  ok(top.some((h) => h.id.startsWith('h')), '跨来源连得多的那组应该排前面');
}

// ⑧.5 显式标签建边（主力方案）
{
  const records = [
    { id: 't1', lane: 'game', at: at(0), text: '放干员要拖', tags: ['方舟', '部署'], refs: [] },
    { id: 't2', lane: 'skill', at: at(900), text: '点卡片上半截', tags: ['方舟', '部署'], refs: [] },
    { id: 't3', lane: 'bili', at: at(1800), text: '看了个方舟视频', tags: ['方舟'], refs: [] },
    { id: 'lonely', lane: 'qq', at: at(3000), text: '一条没有标签的闲聊，也没引用别的', tags: [], refs: [] },
  ];
  const edges = lib.buildLabelEdges(records, { windowMs: 60_000, minWeight: 1.2 });
  const has = (x, y) => edges.some((e) => (e.a === x && e.b === y) || (e.a === y && e.b === x));
  ok(has('t1', 't2'), '共同标签（方舟+部署）应连');
  ok(has('t1', 't3'), '共同标签（方舟）应连，跨来源不限时间');
  eq(has('lonely', 't1'), false, '没有标签也没有引用 → 不连');

  // 同 refs 权重更高
  const withRefs = [
    { id: 'r1', lane: 'game', at: at(0), text: '甲甲甲甲甲甲', tags: [], refs: ['BV1'] },
    { id: 'r2', lane: 'bili', at: at(900), text: '乙乙乙乙乙乙', tags: [], refs: ['BV1'] },
  ];
  const re = lib.buildLabelEdges(withRefs, { minWeight: 1.2 });
  eq(re.length, 1, '同引用应连');
  eq(re[0].weight, 2, '同引用权重 2');

  // tagHubs 过滤元数据标签
  const recs = [
    { id: 'a', lane: 'qq', text: '一', tags: ['qq', 'self', '方舟'] },
    { id: 'b', lane: 'qq', text: '二', tags: ['qq', 'self', '方舟'] },
  ];
  const e2 = lib.buildLabelEdges(recs, { minWeight: 1 });
  const hubs = lib.tagHubs(e2, recs, { topN: 5 });
  eq(hubs.length, 1, '元数据标签要被滤掉，只剩真话题');
  eq(hubs[0].topic, '方舟', '剩下的应该是真话题');
}

// ⑨ 落盘再读
{
  const edges = lib.buildEdges(lib.readEntries(opts), { minWeight: 1 });
  const file = lib.saveEdges(edges, opts);
  ok(fs.existsSync(file), '边要能写盘');
  const back = JSON.parse(fs.readFileSync(file, 'utf8'));
  eq(back.count, edges.length, '写盘条数一致');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`✅ 大库与连接测试通过（${checks} 项断言）`);
