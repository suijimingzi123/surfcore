// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore

/**
 * test-net-guard.mjs —— 网络外联守护（2026-12-13 主人隐私要求）
 *
 * 断言：
 *   1) memory-core 里没有任何联网 API（fetch / http.request / WebSocket / net.connect）
 *   2) net-audit 整体通过（外部域名都在白名单）
 *   3) memory-core 里不出现 http(s):// 字面量（连注释链接都不要）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
let pass = 0;
let fail = 0;
const ok = (cond, name) => { if (cond) { pass += 1; console.log('  ✅ ' + name); } else { fail += 1; console.log('  ❌ ' + name); } };

const NET_CALL = /(fetch\s*\(|https?\.request|WebSocket|net\.connect|https?\.get\s*\()/;
const dir = path.join(REPO, 'memory-core');
const files = fs.readdirSync(dir).filter((n) => /\.js$/.test(n));
ok(files.length >= 10, 'memory-core 文件齐全（' + files.length + ' 个）');

for (const name of files) {
  const text = fs.readFileSync(path.join(dir, name), 'utf8');
  ok(!NET_CALL.test(text), name + ' 无联网调用');
  ok(!/https?:\/\//.test(text), name + ' 无 http(s) 字面量');
}

try {
  const out = execFileSync(process.execPath, [path.join(REPO, 'scripts', 'net-audit.mjs')], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  ok(out.includes('✅ 无'), 'net-audit 全通过（外部域名都在白名单）');
} catch (error) {
  fail += 1;
  console.log('  ❌ net-audit 未通过：' + String(error?.stdout ?? error?.message ?? error).slice(0, 400));
}

console.log(`\n网络守护：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
