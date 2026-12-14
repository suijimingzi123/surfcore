// SPDX-License-Identifier: MIT
// 浮窗静态完整性（2026-12-14 事故：dock.js 里用了 tierLine 却没创建，浮窗整块报"读取失败"）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const src = fs.readFileSync(path.join(REPO, 'plugins', 'surfcore', 'lib', 'dock.js'), 'utf8');

// 所有 tierLine 使用之前必须有 var 声明
const declIdx = src.indexOf('var tierLine');
const useIdx = src.indexOf('tierLine.textContent');
assert.ok(declIdx >= 0, 'dock.js 必须声明 tierLine');
assert.ok(useIdx < 0 || declIdx < useIdx, 'tierLine 必须先声明再使用');
assert.ok(src.includes('typeof tierLine'), 'tierLine 使用处必须有防御（不能把浮窗带崩）');

// 关键元素都要先创建再使用（常见手滑）
for (const name of ['rowsBox', 'linksBox', 'errLine', 'badge']) {
  const d = src.indexOf('var ' + name);
  const u = src.indexOf(name + '.');
  assert.ok(d >= 0, '缺少元素声明：' + name);
  if (u >= 0) assert.ok(d < u, name + ' 必须先声明再使用');
}

console.log('  ✅ 浮窗静态完整性通过（tierLine 已声明 + 防御）');
