// SPDX-License-Identifier: MIT
// 角色目录定位（平台层）2026-12-21
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = await import(`file:///${path.join(REPO, 'src', 'platform', 'character-store.js').replace(/\\/g, '/')}`);
const { findCharacterDirs, resolveCharacterMemoryDir, characterMemoryFiles } = mod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-char-'));
try {
  const chars = path.join(tmp, 'surfcore', 'characters');
  fs.mkdirSync(path.join(chars, 'char-abc'), { recursive: true });
  const env = { DSH_HOME: tmp };

  // 单一角色自动选中
  assert.deepEqual(findCharacterDirs({ env }), [path.join(chars, 'char-abc')]);
  assert.equal(resolveCharacterMemoryDir({ env }), path.join(chars, 'char-abc', 'memory'));
  const files = characterMemoryFiles({ env });
  assert.equal(files.card, path.join(chars, 'char-abc', 'memory', 'memory-card.json'));
  assert.equal(files.inbox, path.join(chars, 'char-abc', 'memory', 'memory-inbox.jsonl'));

  // 显式 characterDir 优先
  assert.equal(resolveCharacterMemoryDir({ env, config: { characterDir: path.join(tmp, 'custom') } }), path.join(tmp, 'custom', 'memory'));

  // 多角色：不猜；必须显式选
  fs.mkdirSync(path.join(chars, 'char-xyz'), { recursive: true });
  assert.throws(() => resolveCharacterMemoryDir({ env }), /发现多个角色/);
  assert.equal(resolveCharacterMemoryDir({ env, character: 'char-xyz' }), path.join(chars, 'char-xyz', 'memory'));
  assert.equal(resolveCharacterMemoryDir({ env: { ...env, SURFCORE_CHARACTER: 'char-abc' } }), path.join(chars, 'char-abc', 'memory'));
  assert.throws(() => resolveCharacterMemoryDir({ env, character: 'char-nope' }), /找不到角色/);

  // 无角色
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-empty-'));
  try {
    assert.throws(() => resolveCharacterMemoryDir({ env: { DSH_HOME: empty } }), /没有找到角色目录/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('✅ 角色目录定位：单角色/多角色显式选择/characterDir 优先/缺角色报错 通过');
