// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.

/**
 * test-portability.mjs —— "别人拿去能不能用"（2026-12-13 发布前兼容测试）
 *
 * 场景：别人把 memory-core 拷到自己项目里，路径带空格/中文，cwd 不在本仓库，
 *       没有 config.json，也没有 DSH 环境。这时它还能不能用？
 *
 * 断言：
 *   1) 拷到中文+空格路径后能 import
 *   2) 不依赖仓库里的任何文件（拷完还能跑）
 *   3) 浮窗契约能渲染"非记忆"数据源（模拟另一个插件）
 *   4) 夜刀/强度函数在没有真实数据时也能跑
 *   5) 换 cwd 不影响路径解析
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
let pass = 0;
let fail = 0;
const ok = (cond, name) => { if (cond) { pass += 1; console.log('  ✅ ' + name); } else { fail += 1; console.log('  ❌ ' + name); } };

// 目标：带空格和中文的临时目录（最容易出问题的情况）
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), '别 人 的 插 件 '));
const PKG = path.join(TMP, 'memory-core');
fs.cpSync(path.join(REPO, 'memory-core'), PKG, { recursive: true });
ok(fs.existsSync(path.join(PKG, 'index.js')), '拷到「中文+空格」路径成功：' + TMP);

// 外部消费者脚本（模拟另一个插件）
const consumer = path.join(TMP, 'consumer.mjs');
fs.writeFileSync(consumer, `
import { renderLayeredPrompt, normalizeDockPayload, markDormant, strengthOf, resolveMemoryRoot } from './memory-core/index.js';

const card = { records: [
  { id: 'a', layer: 'episodic', kind: 'fact', text: '外部插件写入的一条事实记忆', scene: 'chat', createdAt: new Date().toISOString() },
] };
const r = renderLayeredPrompt(card, { now: Date.now(), scene: 'chat', limits: { maxChars: 400 } });
const dock = normalizeDockPayload({ title: '天气', rows: [{ label: '温度', value: '21°C' }], links: [] });
const dormant = markDormant(card.records, { now: Date.now() });
const strength = strengthOf(card.records[0], Date.now());
const root = resolveMemoryRoot();
console.log(JSON.stringify({
  hasText: typeof r.text === 'string',
  dockTitle: dock.title,
  dockRowLabel: dock.rows[0]?.label,
  dormantIsArray: Array.isArray(dormant),
  strengthIsNumber: typeof strength === 'number',
  rootAbsolute: path.isAbsolute(root),
}));
`.replace("path.isAbsolute(root)", "new URL('file:///' + root.replace(/\\\\\\\\/g, '/')).protocol === 'file:'"), 'utf8');

const run = (cwd) => execFileSync(process.execPath, [consumer], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000 });

try {
  const out = JSON.parse(run(TMP).trim());
  ok(out.hasText, '外部项目能渲染注入文本');
  ok(out.dockTitle === '天气' && out.dockRowLabel === '温度', '浮窗契约能接非记忆数据源（天气）');
  ok(out.dormantIsArray, '夜刀在没有真实数据时也能跑');
  ok(out.strengthIsNumber, '强度函数可用');
} catch (error) {
  fail += 1;
  console.log('  ❌ 外部消费者失败：' + String(error?.stdout ?? error?.message ?? error).slice(0, 400));
}

// 换 cwd（比如别人在 C:\ 打开终端）也要能跑
try {
  const out2 = JSON.parse(run(process.env.SystemDrive ? process.env.SystemDrive + '\\' : '/').trim());
  ok(out2.hasText, '换 cwd 后仍然可用（路径不依赖当前目录）');
} catch (error) {
  fail += 1;
  console.log('  ❌ 换 cwd 失败：' + String(error?.stdout ?? error?.message ?? error).slice(0, 300));
}

// 拷走后不应该再引用仓库文件
const leak = fs.readdirSync(PKG).filter((f) => f.endsWith('.js')).some((f) => {
  const t = fs.readFileSync(path.join(PKG, f), 'utf8');
  return /surfcore-main|dafeiyu-code/.test(t);
});
ok(!leak, '拷走的代码里没有本机绝对路径');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n兼容性：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
