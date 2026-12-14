// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore

/**
 * evidence-bundle.mjs —— 免费存证包（2026-12-13）
 *
 * 目的：没有版权登记也能证明"这东西是我先做的"。
 * 做法：把关键文件的 SHA-256、git 提交、时间戳打成一个包，
 *       你把它发到自己邮箱 / 传到网盘 / 上传到任何第三方，
 *       那个第三方的时间就是"在先证据"。
 *
 * 用法：
 *   node scripts/evidence-bundle.mjs
 * 产物：
 *   _evidence/evidence-<时间>.json     （可读，含哈希清单）
 *   _evidence/evidence-<时间>.sha256   （整包校验值，可贴到任何地方）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(REPO, '_evidence');
fs.mkdirSync(OUT, { recursive: true });

const DOCS = [
  'README.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md',
  'memory-core', 'plugins/surfcore/lib', 'src',
];
const EXTRA_FILES = [
  path.join(process.env.USERPROFILE || process.env.HOME || '', 'Documents'),
];

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function collect(rel) {
  const abs = path.join(REPO, rel);
  if (!fs.existsSync(abs)) return [];
  const st = fs.statSync(abs);
  if (st.isFile()) return [{ path: rel, size: st.size, sha256: sha(abs) }];
  const out = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const sub = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...collect(sub));
    else if (/\.(js|mjs|json|md|ps1|vbs|html)$/.test(e.name)) out.push({ path: sub, size: fs.statSync(path.join(REPO, sub)).size, sha256: sha(path.join(REPO, sub)) });
  }
  return out;
}

const files = [];
for (const d of DOCS) files.push(...collect(d));

let git = {};
try {
  git = {
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8', windowsHide: true }).trim(),
    log: execFileSync('git', ['log', '--oneline', '-50'], { cwd: REPO, encoding: 'utf8', windowsHide: true }).trim().split('\n'),
    status: execFileSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8', windowsHide: true }).trim(),
  };
} catch {}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const bundle = {
  project: 'surfcore',
  purpose: 'prior-art evidence bundle (free)',
  createdAt: new Date().toISOString(),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  git,
  fileCount: files.length,
  files,
};
const jsonPath = path.join(OUT, `evidence-${stamp}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(bundle, null, 1) + '\n', 'utf8');

const digest = crypto.createHash('sha256').update(fs.readFileSync(jsonPath)).digest('hex');
const sumPath = jsonPath.replace(/\.json$/, '.sha256');
fs.writeFileSync(sumPath, `${digest}  ${path.basename(jsonPath)}\n`, 'utf8');

console.log(`✅ 存证包：${jsonPath}`);
console.log(`   文件数：${files.length}`);
console.log(`   整包 SHA-256：${digest}`);
console.log(`   校验文件：${sumPath}`);
console.log('\n把这两个文件发到你自己的邮箱（或任何第三方），发送时间就是证据时间。');
console.log('更硬的免费做法：把仓库公开到 GitHub / 上传到 Software Heritage (archive.softwareheritage.org)。');
