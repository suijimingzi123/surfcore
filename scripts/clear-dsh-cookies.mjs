/**
 * clear-dsh-cookies.mjs —— 清理 DSH 的 cookie 数据库（2026-12-13）
 *
 * 背景：DSH 的 cookie 超过 ~40KB 时重启会 431/握手失败（PITFALLS #100 同类问题）。
 * 但 Cookies 是 Chromium 正在使用的 SQLite 文件，**DSH 运行时删不掉也删不干净**。
 *
 * 用法（必须 DSH 完全退出后执行）：
 *   node scripts/clear-dsh-cookies.mjs            # 只报告
 *   node scripts/clear-dsh-cookies.mjs --apply    # 备份后删除
 *
 * 删除后重启 DSH：本地网页会话会重新建立（桌面端 token 不受影响）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APPLY = process.argv.includes('--apply');
const DIR = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), '@deepseek-ai', 'dsh-desktop', 'Network');
const FILES = ['Cookies', 'Cookies-journal', 'Cookies-wal', 'Cookies-shm'];

console.log('cookie 目录：' + DIR);
if (!fs.existsSync(DIR)) {
  console.log('❌ 目录不存在（是不是还没装桌面版？）');
  process.exit(1);
}

// DSH 是否还在跑
let running = false;
try {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe'], { encoding: 'utf8' });
  running = /DeepSeek Harness\.exe/i.test(out);
} catch {}
console.log('DSH 是否在运行：' + (running ? '是' : '否'));

let total = 0;
const existing = [];
for (const name of FILES) {
  const p = path.join(DIR, name);
  if (!fs.existsSync(p)) continue;
  const kb = fs.statSync(p).size / 1024;
  total += kb;
  existing.push({ name, p, kb });
  console.log(`  ${name}：${kb.toFixed(1)} KB`);
}
if (!existing.length) { console.log('没有 cookie 文件，无需清理'); process.exit(0); }
console.log(`合计：${total.toFixed(1)} KB${total > 40 ? '（超过 40KB 阈值，建议清理）' : '（未超阈值）'}`);

if (!APPLY) {
  console.log('\n（只读模式：没动任何文件。要清理加 --apply，且必须先完全退出 DSH）');
  process.exit(0);
}
if (running) {
  console.error('\n❌ 拒绝执行：DSH 还在运行，cookie 文件被占用。请先完全退出 DSH（托盘退出）。');
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDir = path.join(DIR, `_backup-cookies-${stamp}`);
fs.mkdirSync(backupDir, { recursive: true });
for (const item of existing) {
  fs.copyFileSync(item.p, path.join(backupDir, item.name));
  fs.rmSync(item.p, { force: true });
  console.log(`  已备份并删除：${item.name}`);
}
console.log(`\n✅ 清理完成（备份在 ${backupDir}）。现在可以启动 DSH。`);
console.log('如果启动后需要重新登录本地网页，用桌面端给的链接即可。');
