/**
 * test-bridge-boot.mjs —— 桥接真实启动冒烟（2026-12-13）
 *
 * 为什么必须有这个测试（2026-12-13 事故）：
 *   V3 把 bridge 改成用 `createFileBlockProvider`，但**漏了 import**。
 *   `node --check` 只查语法，查不出"引用了没导入的标识符"；
 *   而 `audit-bridge-harness` 的 vm 夹具会把各模块**展开成全局**，
 *   于是"漏 import"在测试里完全看不见——158 个测试全绿，真实启动却
 *   `ReferenceError: createFileBlockProvider is not defined`，QQ 直接断线。
 *
 * 这个测试干一件最简单的事：**真的把 bridge.js 跑起来，看它会不会在第一屏报错**。
 *   · 只看到 `ReferenceError` / `SyntaxError` / `is not defined` 就判失败
 *   · 端口被占用（EADDRINUSE）是"正常现象"（说明模块初始化已经走完），不算失败
 *   · 用临时 DSH_HOME，避免碰到真实用户数据
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const NODE = process.execPath;
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-boot-'));

let checks = 0;
const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };

// 跑 6 秒，收集 stdout/stderr
const child = spawn(NODE, [path.join(REPO, 'src', 'bridge.js')], {
  cwd: REPO,
  env: {
    ...process.env,
    DSH_HOME: tmpHome,               // 隔离用户数据
    SURFCORE_BOOT_TEST: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let output = '';
child.stdout.on('data', (d) => { output += String(d); });
child.stderr.on('data', (d) => { output += String(d); });

const finished = new Promise((resolve) => {
  const timer = setTimeout(() => resolve('timeout'), 6000);
  child.on('exit', (code) => { clearTimeout(timer); resolve(`exit:${code}`); });
});

const result = await finished;
try { child.kill(); } catch {}

const fatal = output.split('\n').filter((line) => (
  /ReferenceError/.test(line)
  || /SyntaxError/.test(line)
  || /is not defined/.test(line)
  || /Cannot find module/.test(line)
));

ok(fatal.length === 0, `桥接启动不能有致命错误（发现：${fatal.slice(0, 2).join(' | ') || '无'}）`);
ok(!/evalmachine|audit-bridge-harness/.test(output), '启动冒烟必须跑真实 bridge.js，不能是 vm 夹具');
// 要么被超时杀掉（说明还在跑=起来了），要么以"已有实例/端口占用"之类可控原因退出
ok(result === 'timeout' || /EADDRINUSE|已有实例|listen/i.test(output) || result === 'exit:0',
  `启动结果应可控（实际 ${result}）`);

fs.rmSync(tmpHome, { recursive: true, force: true });
console.log(`✅ 桥接真实启动冒烟通过（${checks} 项断言，结果 ${result}）`);
