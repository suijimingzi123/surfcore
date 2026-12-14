/**
 * integrity-check.mjs —— 防篡改 / 防流氓污染（2026-12-13 终检 §25.7）
 *
 * 为什么要有：
 *   360/腾讯管家这类"管家"被主人飞了，但**百度系、2345、hao123** 这类更流氓的软件
 *   会往 PATH、hosts、代理、计划任务、甚至 DLL 注入里插一脚。一旦它改到我们
 *   关键文件或劫持网络路径，表现就是"代码没动却跑错"。
 *
 * 它做两件事：
 *   1) 完整性：关键文件的 SHA-256 与基线比对（不一致/缺失就报）
 *   2) 污染面：PATH 可疑目录、hosts 可疑条目、系统代理、可疑计划任务
 *
 * 用法：
 *   node scripts/integrity-check.mjs --save     # 采集基线
 *   node scripts/integrity-check.mjs            # 校验（有退出码）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const STATE = path.join(REPO, 'state');
const BASE = path.join(STATE, 'integrity-baseline.json');
const argv = process.argv.slice(2);

/** 关键文件：跑错一个就可能行为异常 */
const CRITICAL = [
  'plugins/surfcore/lib/index.js',
  'plugins/surfcore/lib/dock.js',
  'plugins/surfcore/lib/client.js',
  'memory-core/memory-card.js',
  'memory-core/strength.js',
  'memory-core/knife.js',
  'memory-core/memory-prompt-layered.js',
  'memory-core/dock-contract.js',
  'memory-core/memory-provider.js',
  'plugins/surfcore/scripts/dock-widget.ps1',
  'plugins/surfcore/scripts/launch-dock.vbs',
  'scripts/dock-widget.ps1',
  'scripts/launch-dock.vbs',
  'src/bridge.js',
  'package.json',
];

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

function collect() {
  const out = {};
  for (const rel of CRITICAL) {
    const abs = path.join(REPO, rel);
    if (exists(abs)) out[rel] = { sha256: sha(abs), size: fs.statSync(abs).size };
  }
  return out;
}

// ── 污染面检查 ──
function polluteCheck() {
  const issues = [];

  // PATH 里不像系统/正常安装目录的条目
  const pathDirs = (process.env.PATH || '').split(';').filter(Boolean);
  const suspicious = pathDirs.filter((d) => /baidu|2345|hao123|sohu|liebao|tencent|qqpcmgr/i.test(d));
  if (suspicious.length) issues.push('PATH 里有可疑目录：' + suspicious.join(' | '));

  // hosts 被改写（常见劫持）
  try {
    const hosts = fs.readFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts'), 'utf8');
    const bad = hosts.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#') && !/^\s*(127\.0\.0\.1|::1|0\.0\.0\.0)\s/.test(l.trim()));
    if (bad.length) issues.push('hosts 有非本地映射：' + bad.slice(0, 5).join(' | '));
  } catch {}

  // 系统代理（流氓软件常改这里劫持流量）
  try {
    const proxy = readRegistryProxy();
    if (proxy) issues.push('系统代理被设置：' + proxy);
  } catch {}

  // 计划任务/服务里出现可疑厂商名
  try {
    const { execFileSync } = require('node:child_process');
    const tasks = execFileSync('schtasks', ['/query', '/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const hits = tasks.split(/\r?\n/).filter((l) => /baidu|2345|hao123|liebao/i.test(l)).slice(0, 5);
    if (hits.length) issues.push('计划任务里有可疑条目：' + hits.map((h) => h.split(',')[0]).join(' | '));
  } catch {}

  return issues;
}

function readRegistryProxy() {
  try {
    const { execFileSync } = require('node:child_process');
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/.test(out);
    if (!enabled) return '';
    const srv = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    const m = /ProxyServer\s+REG_SZ\s+(.+)/.exec(srv);
    return m ? m[1].trim() : '(已启用，但读不到地址)';
  } catch { return ''; }
}

const current = collect();
const base = (() => { try { return JSON.parse(fs.readFileSync(BASE, 'utf8')); } catch { return null; } })();

if (argv.includes('--save')) {
  fs.writeFileSync(BASE, JSON.stringify({ at: new Date().toISOString(), files: current }, null, 1) + '\n', 'utf8');
  console.log(`✅ 基线已保存（${Object.keys(current).length} 个关键文件）→ ${BASE}`);
  process.exit(0);
}

let bad = 0;
if (!base) {
  console.log('⚠️ 没有基线，先跑 --save（本次只做污染面检查）');
} else {
  console.log(`=== 完整性（基线 ${base.at}）===`);
  for (const rel of Object.keys(current)) {
    const b = base.files?.[rel];
    if (!b) { console.log(`  + ${rel}（基线里没有，属新增）`); continue; }
    if (b.sha256 !== current[rel].sha256) {
      bad += 1;
      console.log(`  ❌ ${rel} 被改动（基线 ${b.size}B → 现在 ${current[rel].size}B）`);
    }
  }
  for (const rel of Object.keys(base.files ?? {})) {
    if (!current[rel]) { bad += 1; console.log(`  ❌ ${rel} 不见了`); }
  }
  if (!bad) console.log('  ✅ 全部一致');
}

console.log('\n=== 污染面 ===');
const issues = polluteCheck();
if (!issues.length) console.log('  ✅ PATH / hosts 未见异常');
for (const i of issues) console.log('  ⚠️ ' + i);

console.log(`\n${bad === 0 && !issues.length ? '✅ 通过' : '⚠️ 有 ' + (bad + issues.length) + ' 项需要看'}`);
process.exit(bad === 0 && issues.length === 0 ? 0 : 1);
