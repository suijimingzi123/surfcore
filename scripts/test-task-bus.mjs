/**
 * test-task-bus.mjs —— 任务总线的行为测试（2026-12-12）
 *
 * 分区靠它传活，所以它的正确性直接决定"派出去的活会不会做完"。
 * 重点：状态机不能乱、两人不能领同一个任务、坏数据不能炸。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const bus = await import(`file:///${path.join(REPO, 'src', 'task-bus.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-bus-'));
const opts = { dir };

// ① 建任务
{
  const t = bus.createTask({ goal: '把 0-5 打通过', lane: 'game', inputs: ['state/skills.json'], constraints: ['失败就停'] }, opts);
  ok(t.id, '应返回 id');
  eq(t.status, 'pending', '新建任务应为 pending');
  eq(t.lane, 'game', 'lane 要保留');
  const back = bus.readTask(t.id, opts);
  eq(back.goal, '把 0-5 打通过', '读回来 goal 一致');
  ok(Array.isArray(back.inputs) && back.inputs.length === 1, 'inputs 要保留');
}

// ② 没 goal 不能建
{
  let threw = false;
  try { bus.createTask({ goal: '   ' }, opts); } catch { threw = true; }
  ok(threw, '空 goal 必须报错');
}

// ③ 认领：只能一个人领到
{
  const t = bus.createTask({ goal: '看 B站 新动态', lane: 'bili' }, opts);
  const a = bus.claimTask(t.id, 'workerA', opts);
  eq(a?.status, 'running', '第一次认领成功');
  const b = bus.claimTask(t.id, 'workerB', opts);
  eq(b, null, '已被领走的任务不能再被领');
  eq(bus.readTask(t.id, opts).attempts, 1, 'attempts 记 1');
}

// ④ 完成 / 失败
{
  const t1 = bus.createTask({ goal: '任务一' }, opts);
  bus.claimTask(t1.id, 'w', opts);
  const done = bus.finishTask(t1.id, { ok: true, result: '过了', resultPath: 'state/results/x.md' }, opts);
  eq(done.status, 'done', '完成状态');
  eq(done.result, '过了', '结果要存');
  eq(done.resultPath, 'state/results/x.md', '结果路径要存');

  const t2 = bus.createTask({ goal: '任务二' }, opts);
  bus.claimTask(t2.id, 'w', opts);
  eq(bus.finishTask(t2.id, { ok: false, result: '卡住了' }, opts).status, 'failed', '失败状态');
}

// ⑤ 列表：默认只看未完成
{
  const open = bus.listTasks(opts);
  ok(open.every((t) => t.status === 'pending' || t.status === 'running'), '默认只列未完成');
  const all = bus.listTasks({ ...opts, all: true });
  ok(all.length >= 3, 'all 要能列全部');
}

// ⑥ 坏数据不炸
{
  fs.writeFileSync(path.join(dir, 'bad.json'), '{不是JSON', 'utf8');
  const list = bus.listTasks({ ...opts, all: true });
  ok(Array.isArray(list), '坏 JSON 不能让列表崩');
}

// ⑦ 不存在 / 非法 id
{
  eq(bus.readTask('nope', opts), null, '不存在的任务返回 null');
  eq(bus.claimTask('nope', 'w', opts), null, '认领不存在的任务返回 null');
  eq(bus.finishTask('nope', {}, opts), null, '完成不存在的任务返回 null');
  const t = bus.createTask({ goal: '路径注入测试 ../../evil' }, opts);
  eq(t.file.includes('..'), false, 'id 必须清洗掉 ..');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`✅ 任务总线测试通过（${checks} 项断言）`);
