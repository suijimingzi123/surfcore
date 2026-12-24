// SPDX-License-Identifier: MIT
// 宿主系统 ports 层（paths）2026-12-21
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = await import(`file:///${path.join(REPO, 'src', 'platform', 'paths.js').replace(/\\/g, '/')}`);

// ① homeDir 按平台取环境变量
assert.equal(P.homeDir({ env: { USERPROFILE: 'C:\\Users\\x' }, osHome: '/home/x', platform: 'win32' }), 'C:\\Users\\x');
assert.equal(P.homeDir({ env: { HOME: '/home/x' }, osHome: '/home/x', platform: 'linux' }), '/home/x');
assert.equal(P.homeDir({ env: {}, osHome: '/home/x', platform: 'linux' }), '/home/x');

// ② DSH / surfcore / state 根目录（显式配置优先）
const env = { DSH_HOME: '/tmp/dsh' };
assert.equal(P.dshHome({ env, osHome: '/home/x', platform: 'linux' }), path.resolve('/tmp/dsh'));
assert.equal(P.surfcoreHome({ env, osHome: '/home/x', platform: 'linux' }), path.join(path.resolve('/tmp/dsh'), 'surfcore'));
assert.equal(P.surfcoreHome({ config: { storageRoot: '/data/surf' }, env, osHome: '/home/x', platform: 'linux' }), path.resolve('/data/surf'));
assert.equal(P.surfcoreHome({ env: { SURFCORE_HOME: '/env/surf' }, osHome: '/home/x', platform: 'linux' }), path.resolve('/env/surf'));
assert.equal(P.stateDir({ env, osHome: '/home/x', platform: 'linux' }), path.join(path.resolve('/tmp/dsh'), 'surfcore', 'state'));
assert.equal(P.stateDir({ config: { stateDir: '/var/state' }, env, osHome: '/home/x', platform: 'linux' }), path.resolve('/var/state'));

// ③ 角色目录：显式 > charactersRoot > 传入的 char-* > characters 根
assert.equal(P.characterStoreDir({ config: { characterDir: '/c/one' } }), path.resolve('/c/one'));
assert.equal(P.characterStoreDir({ config: { charactersRoot: '/c/root' } }), path.resolve('/c/root'));
assert.ok(P.characterStoreDir({ characters: ['README.md', 'char-abc'], env, osHome: '/home/x', platform: 'linux' }).endsWith(path.join('characters', 'char-abc')));
assert.ok(P.characterStoreDir({ env, osHome: '/home/x', platform: 'linux' }).endsWith('characters'));

// ④ safeJoin 防穿越
const root = path.resolve('/tmp/root');
assert.equal(P.safeJoin(root, 'state', 'a.json'), path.join(root, 'state', 'a.json'));
assert.throws(() => P.safeJoin(root, '..', 'etc', 'passwd'), /escapes root/);
assert.throws(() => P.safeJoin(root, '..\\evil'), /escapes root/);

// ⑤ 平台名 / 摘要 / posix
assert.equal(P.platformLabel('win32'), 'windows');
assert.equal(P.platformLabel('darwin'), 'macos');
assert.equal(P.platformLabel('linux'), 'linux');
assert.equal(P.toPosix(path.join('a', 'b')), 'a/b');
assert.deepEqual(P.hostSummary({ env: { DSH_HOME: '/tmp/dsh' }, osHome: '/home/x', platform: 'linux' }), { platform: 'linux', home: '/home/x', dshHome: path.resolve('/tmp/dsh') });

console.log('✅ 宿主系统 paths 层：home/DSH/surfcore/state/角色/safeJoin/平台 通过');
