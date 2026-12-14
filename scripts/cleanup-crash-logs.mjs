import fs from 'node:fs';
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const DIR = path.join(process.env.APPDATA ?? '', '@deepseek-ai', 'dsh-desktop', 'logs');
const KEEP = 30; // 超过 30 份就清到只剩最新 30 份
const LOG = path.join(REPO_ROOT, "state/cleanup-crash-run.log");

function log(line) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `[${new Date().toLocaleString('zh-CN')}] ${line}\n`, 'utf8');
}

if (!fs.existsSync(DIR)) {
  console.log(`目录不存在，跳过：${DIR}`);
  process.exit(0);
}

const files = fs.readdirSync(DIR)
  .filter((n) => /^crash-.*\.log$/i.test(n))
  .map((n) => {
    const p = path.join(DIR, n);
    return { name: n, path: p, mtime: fs.statSync(p).mtimeMs };
  })
  .sort((a, b) => b.mtime - a.mtime); // 新 → 旧

const total = files.length;
if (total <= KEEP) {
  console.log(`crash 日志 ${total} 份，未超过 ${KEEP}，不动`);
  log(`检查：${total} 份，未超过 ${KEEP}`);
  process.exit(0);
}

const doomed = files.slice(KEEP);
let removed = 0;
let bytes = 0;
for (const f of doomed) {
  try {
    const size = fs.statSync(f.path).size;
    fs.unlinkSync(f.path);
    removed += 1;
    bytes += size;
  } catch (e) {
    log(`删除失败 ${f.name}: ${e.message}`);
  }
}
const msg = `清理：原有 ${total} 份，删除 ${removed} 份（${Math.round(bytes / 1024)} KB），保留 ${KEEP} 份`;
console.log(msg);
log(msg);
