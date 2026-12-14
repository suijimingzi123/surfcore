import fs from 'node:fs';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const CFG = path.join(REPO_ROOT, "config.json");
const mode = process.argv[2];
if (mode !== 'on' && mode !== 'off') {
  console.error('用法: node mouse-toggle.mjs on|off');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
cfg.control = cfg.control ?? {};
cfg.control.mouseEnabled = mode === 'on';
fs.writeFileSync(CFG, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
const after = JSON.parse(fs.readFileSync(CFG, 'utf8'));
console.log(`鼠标控制：${after.control?.mouseEnabled ? '已开启' : '已关闭'}`);
