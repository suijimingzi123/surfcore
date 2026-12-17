// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of surfcore

/**
 * push-github.mjs —— 把仓库推到 GitHub（2026-12-13）
 *
 * 安全约定：
 *   · token 只从 state/git-token.txt 读（该目录不进 git）
 *   · 不打印 token，不写进 remote 配置（用一次性 URL 推送）
 *   · 推完就删 token 文件，除非加 --keep
 *
 * 用法：
 *   node scripts/push-github.mjs            # 推 master
 *   node scripts/push-github.mjs --branch main
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TOKEN_FILE = path.join(REPO, 'state', 'git-token.txt');
const OWNER = 'suijimingzi123';
const REPO_NAME = 'surfcore';
const args = process.argv.slice(2);
const branchIdx = args.indexOf('--branch');
const branch = branchIdx >= 0 ? args[branchIdx + 1] : 'master';
const keep = args.includes('--keep');

if (!fs.existsSync(TOKEN_FILE)) {
  console.error('❌ 缺少 state/git-token.txt（把 GitHub token 粘进去，只含 token 本身）');
  process.exit(2);
}
const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
if (!/^gh[ps]_[A-Za-z0-9_]{20,}$/.test(token) && !/^[A-Za-z0-9_]{30,}$/.test(token)) {
  console.error('❌ token 格式看起来不对（应以 ghp_/gho_/github_pat_ 开头，或至少 30 位）');
  process.exit(2);
}

const mask = (s) => s.replace(token, '***');
const git = (argv) => {
  try {
    return execFileSync('git', argv, { cwd: REPO, encoding: 'utf8', windowsHide: true });
  } catch (error) {
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    throw new Error(mask(out).slice(0, 800) || String(error.message));
  }
};

try {
  console.log('当前分支：' + git(['rev-parse', '--abbrev-ref', 'HEAD']).trim());
  console.log('HEAD：' + git(['rev-parse', '--short', 'HEAD']).trim());
  const url = ["https://", OWNER, ":", token, "@github.com/", OWNER, "/", REPO_NAME, ".git"].join("");
  console.log(`推送 ${branch} → github.com/${OWNER}/${REPO_NAME} …`);
  const out = git(['push', url, `${branch}:${branch}`, '--force-with-lease']);
  console.log(mask(out).trim() || '推送完成');
  console.log('\n✅ 已推送。仓库地址：https://github.com/' + OWNER + '/' + REPO_NAME);
} catch (error) {
  console.error('\n❌ 推送失败：' + String(error.message ?? error));
  console.error('常见原因：仓库还没创建 / token 没勾 repo 权限 / 账号名不对');
  process.exitCode = 1;
} finally {
  if (!keep) {
    try { fs.unlinkSync(TOKEN_FILE); console.log('已删除 state/git-token.txt'); } catch {}
  }
}
