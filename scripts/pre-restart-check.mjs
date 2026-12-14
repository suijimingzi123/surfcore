import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const HOME = process.env.USERPROFILE;
const PROFILE = path.join(HOME, '.dsh', 'profiles', 'desktop');
const REPO = REPO_ROOT;
const COOKIE = path.join(process.env.APPDATA ?? '', '@deepseek-ai', 'dsh-desktop', 'Network', 'Cookies');
const CRASH_DIR = path.join(process.env.APPDATA ?? '', '@deepseek-ai', 'dsh-desktop', 'logs');

const results = [];
const add = (level, name, detail) => results.push({ level, name, detail });

function noBom(p) {
  const b = fs.readFileSync(p);
  return !(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf);
}

// 1) profile package.json
const pkgPath = path.join(PROFILE, 'package.json');
try {
  if (!fs.existsSync(pkgPath)) throw new Error('不存在');
  if (!noBom(pkgPath)) throw new Error('带 BOM（DSH 会把它当坏 JSON 崩掉）');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const bundles = pkg?.dsh?.profile?.bundles ?? [];
  if (!bundles.includes('surfcore')) add('FAIL', 'package.json', 'bundles 里没有 surfcore');
  else add('PASS', 'package.json', `bundles=${bundles.join(',')}`);
  const link = pkg?.dependencies?.surfcore;
  if (link?.startsWith('link:')) {
    const target = link.slice(5);
    if (fs.existsSync(target)) add('PASS', 'surfcore link', target);
    else add('FAIL', 'surfcore link', `目标不存在：${target}`);
  }
} catch (e) {
  add('FAIL', 'package.json', e.message);
}

// 2) cordis.patch.yml + MCP 条目
// 2026-11-21：从「数 4 条」改成「按必需 id 点名」——加一条 MCP（files-safe）不该算失败，
// 缺一条才是真的坏事。
const REQUIRED_MCP_IDS = ['mcp-snowluma', 'mcp-snowluma-host', 'mcp-web-search-safe', 'mcp-files-safe'];
const patchPath = path.join(PROFILE, 'cordis.patch.yml');
try {
  if (!noBom(patchPath)) throw new Error('带 BOM');
  const patch = fs.readFileSync(patchPath, 'utf8');
  const ids = [...patch.matchAll(/- id: (mcp-[\w-]+)/g)].map((m) => m[1]);
  const missing = REQUIRED_MCP_IDS.filter((id) => !ids.includes(id));
  if (missing.length) add('FAIL', 'cordis.patch.yml', `缺 MCP：${missing.join(', ')}（现有 ${ids.join(', ') || '无'}）`);
  else add('PASS', 'cordis.patch.yml', `${ids.length} 条：${ids.join(', ')}`);
  // 每个 MCP 脚本存在 + 语法过
  const files = [...patch.matchAll(/- '([^']*mcp-[^']*\.js)'/g)].map((m) => m[1]);
  for (const f of files) {
    if (!fs.existsSync(f)) { add('FAIL', 'MCP 脚本', `不存在：${f}`); continue; }
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) add('FAIL', 'MCP 语法', `${path.basename(f)}: ${(r.stderr || '').split('\n')[0]}`);
  }
  if (files.length) add('PASS', 'MCP 脚本语法', `${files.length} 个`);
} catch (e) {
  add('FAIL', 'cordis.patch.yml', e.message);
}

// 3) 插件目录
const pluginDir = path.join(HOME, '.dsh', 'plugins', 'surfcore');
if (fs.existsSync(path.join(pluginDir, 'package.json'))) add('PASS', '插件目录', pluginDir);
else add('FAIL', '插件目录', `缺 package.json：${pluginDir}`);

// 4) profile node_modules 链接（缺了也能跑，但建议有）
const junction = path.join(PROFILE, 'node_modules', 'surfcore');
if (fs.existsSync(junction)) add('PASS', 'surfcore 链接', junction);
else add('WARN', 'surfcore 链接', 'profile/node_modules/surfcore 不存在（可能需要 pnpm install）');

// 5) cookie jar（> 12KB 容易 431 崩）
try {
  const kb = fs.statSync(COOKIE).size / 1024;
  if (kb > 40) add('FAIL', 'cookie 体积', `${kb.toFixed(1)} KB，超过 40KB，先清 cookie 再重启`);
  else add('PASS', 'cookie 体积', `${kb.toFixed(1)} KB`);
} catch {
  add('WARN', 'cookie 体积', '读不到 Cookies 文件（首次启动可忽略）');
}

// 6) 崩溃日志数量（信息）
try {
  const n = fs.readdirSync(CRASH_DIR).filter((f) => /^crash-.*\.log$/.test(f)).length;
  add(n > 30 ? 'WARN' : 'PASS', '崩溃日志', `${n} 份`);
} catch {
  add('WARN', '崩溃日志', '读不到日志目录');
}

// 7) 桥接入口脚本
if (fs.existsSync(path.join(REPO, 'src', 'bridge.js'))) add('PASS', '桥接脚本', 'src/bridge.js');
else add('FAIL', '桥接脚本', 'src/bridge.js 不存在');

// 输出
const icon = { PASS: '✅', WARN: '⚠️ ', FAIL: '❌' };
for (const r of results) console.log(`${icon[r.level]} ${r.name}：${r.detail}`);
const fails = results.filter((r) => r.level === 'FAIL').length;
const warns = results.filter((r) => r.level === 'WARN').length;
console.log(`\n结论：${fails ? `❌ ${fails} 项不通过，先修再重启` : warns ? `⚠️ ${warns} 项警告，可以重启（注意上面的提示）` : '✅ 全部通过，可以重启'}`);
process.exit(fails ? 1 : 0);
