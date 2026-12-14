// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore

/**
 * net-audit.mjs —— 网络外联审计（2026-12-13 隐私要求）
 *
 * 主人要求：默认本地运行，**不做任何主动外传**；记忆系统本身不上网。
 * 这个脚本把"哪些文件会联网、连到哪"摊开，防止以后被偷偷加进外联代码。
 *
 * 规则：
 *   · memory-core/ 必须**零外联**（任何 http/ws/net.connect 都算违规）
 *   · 其它目录允许的外联必须在 ALLOW 名单里（B站、模型、更新、搜索等已知功能）
 *   · 出现新域名 → 退出码 1，必须人工确认后再加进白名单
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

/** 已知功能的外联白名单（加新域名必须先写进这里，并说明用途） */
const ALLOW = {
  'api-docs.deepseek.com': '模型文档链接',
  'npmmirror.com': '依赖镜像',
  'nodejs.org': '环境检测文档链接',
  'pan.xunlei.com': '网盘链接',
  'ghfast.top': '更新下载加速',
  'passport.bilibili.com': 'B站扫码登录',
  '127.0.0.1': '本地桥接/DSH',
  localhost: '本地桥接/DSH',
  'api.github.com': '更新检查',
  'github.com': '更新检查/文档链接',
  'codeload.github.com': '更新下载',
  'gh-proxy.com': '更新下载加速',
  'ghproxy.net': '更新下载加速',
  'api.bilibili.com': 'B站功能',
  'www.bilibili.com': 'B站功能',
  'space.bilibili.com': 'B站功能',
  't.bilibili.com': 'B站功能',
  'api.deepseek.com': '模型调用（经 DSH）',
  'cn.bing.com': '搜索兜底',
  'p.qpic.cn': 'QQ 图片',
  'gxh.vip.qq.com': 'QQ 相关',
  'pan.quark.cn': '网盘链接',
  'console.volcengine.com': '语音服务文档链接',
};

const DIRS = ['memory-core', 'plugins/surfcore/lib', 'src'];
const NET_CALL = /(fetch\s*\(|https?\.request|WebSocket|net\.connect|https?\.get\s*\()/;

const findings = [];
const violations = [];

for (const dir of DIRS) {
  const abs = path.join(REPO, dir);
  if (!fs.existsSync(abs)) continue;
  for (const name of fs.readdirSync(abs)) {
    if (!/\.(js|mjs)$/.test(name)) continue;
    const file = path.join(abs, name);
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.join(dir, name);
    const hasNet = NET_CALL.test(text);
    const hosts = new Set();
    for (const m of text.matchAll(/https?:\/\/([A-Za-z0-9.\-]+)/g)) hosts.add(m[1]);
    if (hasNet) findings.push({ rel, hosts: [...hosts] });
    if (dir === 'memory-core' && (hasNet || hosts.size)) {
      violations.push(`${rel} 是记忆核心，却出现外联代码或外部域名`);
    }
    for (const h of hosts) {
      if (/^\.+$/.test(h)) continue;   // 文档里的 https://... 占位
      if (h.startsWith('127.') || h === 'localhost') continue;
      if (!ALLOW[h]) violations.push(`${rel} 出现未登记的外部域名：${h}`);
    }
  }
}

console.log('=== 会联网的文件 ===');
if (!findings.length) console.log('  （无）');
for (const f of findings) console.log(`  ${f.rel.padEnd(44)} ${f.hosts.join(', ').slice(0, 80)}`);

console.log('\n=== 违规 ===');
if (!violations.length) console.log('  ✅ 无：memory-core 零外联，其它外联都在白名单');
for (const v of violations) console.log('  ❌ ' + v);

process.exit(violations.length ? 1 : 0);
