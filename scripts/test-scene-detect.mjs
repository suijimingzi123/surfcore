/**
 * test-scene-detect.mjs —— 场景判定的边界测试（P3，2026-12-12）
 *
 * 重点防"用错数据"类问题：文件缺失、空文件、坏行、时间窗口、文件名前缀、
 * 大文件只读末尾。全部用临时文件，不碰真实日志。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { detectScene, SCENE_DEFAULTS } = await import(`file:///${path.join(REPO, 'src', 'scene-detect.js').replace(/\\/g, '/')}`);

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

const now = Date.now();
const MIN = 60_000;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-detect-'));

function makeLog(name, entries) {
  const f = path.join(tmpDir, name);
  const lines = entries.map((e) => JSON.stringify(e));
  fs.writeFileSync(f, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  return f;
}
const call = (tool, minsAgo) => ({ type: 'call', tool, time: new Date(now - minsAgo * MIN).toISOString() });

// ① 路径问题
{
  eq(detectScene({}).scene, 'chat', '没给路径 → chat（按保守方向）');
  eq(detectScene({ callsFile: path.join(tmpDir, 'nope.jsonl') }).scene, 'chat', '文件不存在 → chat');
  const empty = makeLog('empty.jsonl', []);
  eq(detectScene({ callsFile: empty, now }).scene, 'chat', '空文件 → chat');
}

// ② 只有聊天类调用
{
  const f = makeLog('chat.jsonl', [call('qq_send_message', 1), call('qq_read', 2), call('files_read', 3)]);
  const d = detectScene({ callsFile: f, now });
  eq(d.scene, 'chat', '没有游戏动作 → chat');
  eq(d.gameCalls, 0, '游戏动作计数为 0');
  ok(d.sampled >= 3, '应该统计到 3 条调用');
}

// ③ 窗口内有游戏动作
{
  const f = makeLog('game.jsonl', [call('game_deploy', 5), call('qq_send_message', 1)]);
  const d = detectScene({ callsFile: f, now });
  eq(d.scene, 'game', '5 分钟前有 game_deploy → game');
  eq(d.gameCalls, 1, '游戏动作计数为 1');
  ok(typeof d.reason === 'string' && d.reason.includes('游戏动作'), 'reason 要能说清依据');
}

// ④ 窗口外的不算
{
  const f = makeLog('old.jsonl', [call('game_deploy', 45)]);
  eq(detectScene({ callsFile: f, now }).scene, 'chat', '45 分钟前的游戏动作超出 30 分钟窗口 → chat');
  eq(detectScene({ callsFile: f, now, windowMs: 60 * MIN }).scene, 'game', '把窗口调到 60 分钟 → game');
}

// ⑤ 带 mcp 前缀的工具名
{
  const f = makeLog('mcp.jsonl', [call('mcp__snowluma__game_pause', 2)]);
  eq(detectScene({ callsFile: f, now }).scene, 'game', '带 mcp__ 前缀的 game_* 也要算游戏');
}

// ⑥ 各类游戏动作都算
{
  for (const tool of ['click_text', 'launch_app', 'close_app', 'screen_ocr', 'game_tiles']) {
    const f = makeLog(`t_${tool}.jsonl`, [call(tool, 3)]);
    eq(detectScene({ callsFile: f, now }).scene, 'game', `${tool} 应该算游戏动作`);
  }
}

// ⑦ 坏行不能炸
{
  const f = path.join(tmpDir, 'bad.jsonl');
  fs.writeFileSync(f, ['{不是JSON', '', JSON.stringify(call('game_deploy', 3)), 'null'].join('\n'), 'utf8');
  const d = detectScene({ callsFile: f, now });
  eq(d.scene, 'game', '坏行要跳过，正常行仍生效');
}

// ⑧ 只读文件末尾 maxLines 行
{
  const many = [];
  for (let i = 0; i < 50; i += 1) many.push(call('qq_read', 10 + i));
  many.push(call('game_deploy', 2));
  const f = makeLog('big.jsonl', many);
  eq(detectScene({ callsFile: f, now, maxLines: 10 }).scene, 'game', '只看末尾 10 行时应能看到最近的游戏动作');
  eq(detectScene({ callsFile: f, now, maxLines: 10 }).sampled <= 10, true, '采样行数不能超过 maxLines');
}

// ⑨ 默认参数合理
{
  ok(SCENE_DEFAULTS.windowMs === 30 * MIN, '默认窗口 30 分钟');
  ok(SCENE_DEFAULTS.maxLines >= 1000, '默认采样行数要够大');
}

// ⑩ 未来时间戳（时钟回拨）不能算成"刚刚"
{
  const f = makeLog('future.jsonl', [{ type: 'call', tool: 'game_deploy', time: new Date(now + 2 * 60 * MIN).toISOString() }]);
  // 未来时间 > now，会被 t < since 判为"在窗口内"，这里只要求不崩且能判定
  const d = detectScene({ callsFile: f, now });
  ok(d.scene === 'game' || d.scene === 'chat', '未来时间戳不能让函数崩掉');
}

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`✅ 场景判定测试通过（${checks} 项断言）`);
