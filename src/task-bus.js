// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
/**
 * task-bus.js —— 分区用的"任务总线"（2026-12-12）
 *
 * 设计见 `记忆系统-人脑模型设计-2026-12-12.md` §21。用途：
 *   主会话（调度）写一个任务文件 → 专职子会话（方舟 / B站 / 查资料）领走干活
 *   → 写结果 → 主会话只读结果摘要。
 *
 * 为什么用文件而不是对话传递：
 *   会话之间传"意思"很贵（要把上下文搬过去）；传"文件路径"几乎免费。
 *   而且文件就是状态，不需要同步。
 *
 * 全部是纯文件操作，零 token、可测、可回滚。
 */
import fs from 'node:fs';
import path from 'node:path';

export const TASK_STATUS = Object.freeze(['pending', 'running', 'done', 'failed']);

/** 任务目录（可被环境变量覆盖，测试用临时目录）。 */
export function taskDir(options = {}) {
  return options.dir || process.env.TASK_BUS_DIR || path.join(process.cwd(), 'state', 'tasks');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeId(id) {
  return String(id ?? '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80);
}

/**
 * 建一个任务。返回任务对象（含 id、路径）。
 * @param {{goal:string, inputs?:string[], constraints?:string[], lane?:string, note?:string}} task
 * @param {{dir?:string, now?:number, id?:string}} options
 */
export function createTask(task, options = {}) {
  const dir = ensureDir(taskDir(options));
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const goal = String(task?.goal ?? '').trim();
  if (!goal) throw new Error('任务必须有 goal');
  const id = safeId(options.id || `${new Date(now).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`);
  const record = {
    id,
    goal,
    lane: String(task?.lane ?? 'general'),
    inputs: Array.isArray(task?.inputs) ? task.inputs.map(String) : [],
    constraints: Array.isArray(task?.constraints) ? task.constraints.map(String) : [],
    note: String(task?.note ?? ''),
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    claimedBy: '',
    result: '',
    resultPath: '',
    attempts: 0,
  };
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(record, null, 1)}\n`, 'utf8');
  return { ...record, file };
}

/** 读一个任务；不存在返回 null。 */
export function readTask(id, options = {}) {
  const file = path.join(taskDir(options), `${safeId(id)}.json`);
  if (!fs.existsSync(file)) return null;
  try { return { ...JSON.parse(fs.readFileSync(file, 'utf8')), file }; } catch { return null; }
}

function writeTask(record, options = {}) {
  const file = record.file || path.join(taskDir(options), `${safeId(record.id)}.json`);
  const next = { ...record, updatedAt: new Date().toISOString() };
  delete next.file;
  fs.writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`, 'utf8');
  return { ...next, file };
}

/** 认领任务（pending → running）。已被别人领走则返回 null。 */
export function claimTask(id, who = 'worker', options = {}) {
  const t = readTask(id, options);
  if (!t || t.status !== 'pending') return null;
  return writeTask({ ...t, status: 'running', claimedBy: String(who), attempts: Number(t.attempts ?? 0) + 1 }, options);
}

/** 完成任务。result 写摘要（几行），详细内容写 resultPath 指向的文件。 */
export function finishTask(id, { ok = true, result = '', resultPath = '' } = {}, options = {}) {
  const t = readTask(id, options);
  if (!t) return null;
  if (!TASK_STATUS.includes(t.status)) return null;
  return writeTask({ ...t, status: ok ? 'done' : 'failed', result: String(result).slice(0, 2000), resultPath: String(resultPath) }, options);
}

/** 列任务（默认只列未完成的）。 */
export function listTasks(options = {}) {
  const dir = taskDir(options);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const t = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (options.all || t.status === 'pending' || t.status === 'running') out.push(t);
    } catch {}
  }
  out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return out;
}
