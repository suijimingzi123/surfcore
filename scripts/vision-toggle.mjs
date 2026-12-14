import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const CFG = path.join(REPO_ROOT, "config.json");
const mode = process.argv[2];
if (mode !== 'on' && mode !== 'off') {
  console.error('用法: node vision-toggle.mjs on|off');
  process.exit(2);
}

const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
cfg.vision = cfg.vision ?? {};
cfg.vision.enabled = mode === 'on';
fs.writeFileSync(CFG, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
console.log(`线上视觉：${cfg.vision.enabled ? '已开启' : '已关闭'}（model=${cfg.vision.model ?? '未配置'}）`);

const schtasks = (args) => {
  const r = spawnSync('schtasks', args, { encoding: 'utf8', windowsHide: true });
  return (r.stdout ?? '').trim() || (r.stderr ?? '').trim();
};

if (mode === 'off') {
  // 停本地 llama-server 与本机看门狗
  spawnSync('taskkill', ['/IM', 'llama-server.exe', '/F'], { windowsHide: true });
  spawnSync('schtasks', ['/Change', '/TN', 'LocalVLM-守护', '/DISABLE'], { windowsHide: true });
  spawnSync('schtasks', ['/Change', '/TN', 'LocalVLM-开机启动', '/DISABLE'], { windowsHide: true });
  console.log('本地视觉服务：已停，看门狗：已停用');
} else {
  // 开启时只开线上；本地服务保持停用（省显卡、省电）
  console.log('本地服务仍保持停用（用线上的就够）');
}

const after = JSON.parse(fs.readFileSync(CFG, 'utf8'));
console.log(`当前 config.json → vision.enabled = ${after.vision?.enabled}`);
