/**
 * rename-workspaces.mjs —— 工作区改名工具（2026-12-13，V2 工作区模块化）
 *
 * 为什么能做（之前我说"不能改名"是错的）：
 *   桥接调的是 `api.workspace.create({ path: dir })`——**按 path 幂等创建**，
 *   title 只是显示名。所以改 title **不动 workspaceId、不动会话绑定**，不会丢会话。
 *
 * 为什么需要它：
 *   主人手动点工作区进来看东西，名字模糊就会点错（见交接 §13）。
 *   现在有 6 个，其中两个都叫"QQ 聊天"，一个"（旧）"，容易点错。
 *
 * 安全设计：
 *   · 默认 dry-run，只打印，不写文件
 *   · --apply 前先把 workspace.json 备份到同目录（带时间戳）
 *   · **必须先关闭 DSH**：DSH 运行时会用自己的内存副本覆盖该文件
 *   · 只改 title，不删不建不走 path
 *
 * 用法：
 *   node scripts/rename-workspaces.mjs                 # 看现状 + 建议
 *   node scripts/rename-workspaces.mjs --apply         # 真改（改前请关 DSH）
 *   node scripts/rename-workspaces.mjs --apply --map "旧名=新名,旧名2=新名2"
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REG_FILE = path.join(os.homedir(), '.dsh', 'storages', 'workspace.json');
const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const mapArgIdx = argv.indexOf('--map');
const MAP = new Map();
if (mapArgIdx >= 0) {
  for (const pair of String(argv[mapArgIdx + 1] ?? '').split(',')) {
    const [from, to] = pair.split('=').map((s) => s.trim());
    if (from && to) MAP.set(from, to);
  }
}

// 建议名（按 §13：<领域>-<用途>，一眼看懂）
const SUGGEST = new Map([
  ['QQ 聊天', '聊天-QQ'],
  ['QQ 聊天（旧）', '_废弃-QQ聊天旧目录'],
  ['QQ 黑话学习', '黑话-学习'],
  ['B站生物钟', 'B站-生物钟'],
  ['surfcore-main', '桥接-主程序'],
  ['default-workspace', '默认-工作区'],
]);

if (!fs.existsSync(REG_FILE)) {
  console.error('找不到 DSH 工作区注册表：' + REG_FILE);
  process.exit(1);
}
const raw = fs.readFileSync(REG_FILE, 'utf8');
const data = JSON.parse(raw);
const workspaces = data?.tables?.workspaces ?? {};

// 检测 DSH 是否在跑（跑着改会被覆盖）
let dshRunning = false;
try {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe'], { encoding: 'utf8' });
  dshRunning = /DeepSeek Harness\.exe/i.test(out);
} catch {}

console.log('DSH 工作区注册表：' + REG_FILE);
console.log('DSH 是否在运行：' + (dshRunning ? '是（--apply 会被覆盖，请先关闭）' : '否'));
console.log('');
console.log('  当前名字'.padEnd(22) + '建议名字'.padEnd(22) + '路径');
console.log('  ' + '-'.repeat(90));

const plan = [];
for (const [id, ws] of Object.entries(workspaces)) {
  const title = String(ws?.title ?? '');
  const target = MAP.get(title) ?? SUGGEST.get(title) ?? '';
  const change = target && target !== title;
  if (change) plan.push({ id, title, target, path: ws?.path ?? '' });
  console.log(
    '  ' + title.padEnd(20)
    + (change ? '→ ' + target : '（不变）').padEnd(24)
    + String(ws?.path ?? '')
  );
}

console.log('');
if (!plan.length) {
  console.log('没有需要改的名字。');
  process.exit(0);
}
console.log(`计划改 ${plan.length} 个：`);
for (const p of plan) console.log(`  · ${p.title} → ${p.target}`);

if (!APPLY) {
  console.log('\n（dry-run：没写任何文件。要真改加 --apply，且先关闭 DSH）');
  process.exit(0);
}
if (dshRunning) {
  console.error('\n❌ 拒绝执行：DSH 正在运行，改了会被它覆盖。请先完全退出 DSH 再跑。');
  process.exit(2);
}

// 备份
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = `${REG_FILE}.bak-rename-${stamp}`;
fs.writeFileSync(backup, raw, 'utf8');
console.log('\n已备份：' + backup);

for (const p of plan) {
  workspaces[p.id].title = p.target;
  workspaces[p.id].updatedAt = new Date().toISOString();
}
fs.writeFileSync(REG_FILE, JSON.stringify(data, null, 1), 'utf8');
console.log(`✅ 改了 ${plan.length} 个工作区的名字。重启 DSH 后生效。`);
console.log('回滚：把备份文件覆盖回去即可（' + backup + '）');
