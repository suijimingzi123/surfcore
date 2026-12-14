// teach-cli.mjs —— 桌面快捷方式用的命令行：教按钮 / 教界面 / 看她学了什么。
//
// 用法：
//   node scripts/teach-cli.mjs button <按钮名> [界面名] [--wait 3]
//   node scripts/teach-cli.mjs screen <界面名>
//   node scripts/teach-cli.mjs list
//
// 设计要点：普通命令行打字比在聊天里描述方便，而且「等 3 秒让你把鼠标指过去」这个动作
// 只有本地窗口能做。写进去的是比例，换窗口大小也有效。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const NODE = process.execPath;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1).filter((a) => !a.startsWith('--'));
  const waitIdx = argv.indexOf('--wait');
  const waitSec = waitIdx >= 0 ? Number(argv[waitIdx + 1]) || 3 : 3;

  if (cmd === 'list' || !cmd) {
    const { learnedSummary } = await import('file://' + path.join(REPO, 'src', 'game-learn.js').replace(/\\/g, '/'));
    const list = learnedSummary();
    if (!list.length) { console.log('还没学过任何界面。'); return; }
    console.log('已学的界面：');
    for (const x of list) console.log(`  ${x.screen}：${x.buttons} 个按钮 / ${x.texts} 段文字`);
    return;
  }

  if (cmd === 'button') {
    const name = rest[0];
    const screen = rest[1] || null;
    if (!name) { console.log('用法：teach-cli.mjs button <按钮名> [界面名]'); process.exit(1); }
    console.log(`\n按钮名：${name}`);
    console.log(`请在 ${waitSec} 秒内把鼠标指到游戏里的这个按钮上……`);
    for (let i = waitSec; i > 0; i--) { process.stdout.write(`\r  ${i} 秒`); await sleep(1000); }
    process.stdout.write('\r                     \r');
    const { teachButton, cursorPos } = await import('file://' + path.join(REPO, 'src', 'game-learn.js').replace(/\\/g, '/'));
    const pos = await cursorPos();
    console.log(`鼠标在 (${pos?.x}, ${pos?.y})`);
    const r = await teachButton(name, { screen });
    console.log(`✅ 已记住：「${r.name}」在「${r.screen}」，比例 (${r.ratio[0]}, ${r.ratio[1]})`);
    console.log(`   文件：${r.file}`);
    return;
  }

  if (cmd === 'screen') {
    const name = rest[0];
    if (!name) { console.log('用法：teach-cli.mjs screen <界面名>'); process.exit(1); }
    console.log(`正在把当前画面记成「${name}」（要 OCR 读字，约 10 秒）……`);
    const { teachScreen } = await import('file://' + path.join(REPO, 'src', 'game-learn.js').replace(/\\/g, '/'));
    const r = await teachScreen(name);
    console.log(`✅ 已记下「${r.name}」：${r.size[0]}x${r.size[1]}，读到 ${r.texts} 段文字`);
    if (r.sample?.length) console.log(`   文字样本：${r.sample.join(' / ')}`);
    console.log(`   文件：${r.file}`);
    return;
  }

  console.log('未知命令。可用：button / screen / list');
}

main().catch((e) => { console.error('出错：' + (e?.message ?? e)); process.exit(1); });
