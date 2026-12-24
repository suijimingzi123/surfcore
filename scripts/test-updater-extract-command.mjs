// SPDX-License-Identifier: MIT
// 插件自更新 ZIP 解压命令跨系统（2026-12-23）
import assert from 'node:assert/strict';
import { zipExtractCommand } from '../plugins/surfcore/lib/updates.js';

const w = zipExtractCommand('win32', "C:\\a b\\it's.zip", 'C:\\out dir');
assert.equal(w.command, 'powershell');
assert.equal(w.args[0], '-NoProfile');
assert.equal(w.args[1], '-Command');
assert.ok(w.args[2].includes("Expand-Archive -LiteralPath 'C:\\a b\\it''s.zip'"));
assert.ok(w.args[2].includes("-DestinationPath 'C:\\out dir' -Force"));

for (const platform of ['darwin', 'linux']) {
  const u = zipExtractCommand(platform, '/tmp/x.zip', '/tmp/out dir');
  assert.equal(u.command, 'unzip');
  assert.deepEqual(u.args, ['-q', '-o', '/tmp/x.zip', '-d', '/tmp/out dir']);
}

console.log('✅ 插件更新 ZIP 解压命令：Windows PowerShell / mac+Linux unzip 通过');
