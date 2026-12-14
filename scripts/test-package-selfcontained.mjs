/**
 * test-package-selfcontained.mjs —— 包自包含守护（2026-12-13 插件化第 3 批）
 *
 * 为什么有它：memory-core 要能单独安装给别人用。只要有人图方便写一句
 * `import x from '../src/xxx.js'`，这个包在别人机器上就装不起来——
 * 而且在本仓库里跑测试**完全正常**，发现不了。
 *
 * 规则：
 *   · memory-core 下所有 .js 只允许 import：node: 内置、包内相对路径、npm 包
 *   · 出现 '../src/'、'../../src/' 一律失败
 *   · package.json 必须存在且入口指向 index.js
 *   · 用包名 import 能得到全部关键导出
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CORE = path.join(REPO, 'memory-core');

let checks = 0;
const ok = (c, label) => { assert.ok(c, label); checks += 1; };
const eq = (a, b, label) => { assert.equal(a, b, `${label}（实际 ${a}，期望 ${b}）`); checks += 1; };

// ① package.json 合规
{
  const pkg = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8'));
  eq(pkg.name, 'surfcore-memory', '包名');
  eq(pkg.type, 'module', 'type 必须是 module');
  eq(pkg.main, './index.js', '入口必须指向 index.js');
  ok(fs.existsSync(path.join(CORE, 'index.js')), 'index.js 必须存在');
  ok(Array.isArray(pkg.files) && pkg.files.length > 5, 'files 必须列出要发布的文件');
}

// ② 不许伸手到包外
{
  const bad = [];
  for (const name of fs.readdirSync(CORE)) {
    if (!name.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(CORE, name), 'utf8');
    for (const m of src.matchAll(/from\s+'([^']+)'/g)) {
      const spec = m[1];
      if (spec.startsWith('node:')) continue;
      if (spec.startsWith('./') || spec.startsWith('../')) {
        // 包内相对路径：解析后必须仍在 memory-core 内
        const resolved = path.resolve(CORE, spec);
        if (!resolved.startsWith(CORE)) bad.push(`${name} → ${spec}`);
        continue;
      }
      // 裸包名：允许（npm 依赖）
    }
  }
  eq(bad.length, 0, `memory-core 里不许引用包外文件${bad.length ? '：' + bad.join(', ') : ''}`);
}

// ③ 用包名 import 能拿到关键导出
{
  const core = await import('surfcore-memory');
  const names = Object.keys(core);
  ok(names.length >= 100, `包名 import 导出数量应 ≥100（实际 ${names.length}）`);
  for (const must of ['loadMemoryCard', 'renderMemoryCard', 'renderLayeredPrompt', 'createFileBlockProvider', 'dedupeRecords', 'markDormant', 'pickReplay', 'pickRehearsal', 'buildLabelEdges', 'detectScene', 'resolveSwitches', 'auditSwitches']) {
    ok(names.includes(must), `包必须导出 ${must}`);
  }
}

console.log(`✅ 包自包含守护通过（${checks} 项断言）`);
