import fs from 'node:fs';
import path from 'node:path';

function resolveMemoryDir() {
  const env = process.env.SURFCORE_MEMORY_DIR;
  if (env) return env;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [path.join(home, '大肥鱼记忆'), 'D:\\大肥鱼记忆'];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const MEMORY_DIR = resolveMemoryDir();
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const HOME = process.env.USERPROFILE;
const CHAR_ROOT = path.join(HOME, '.dsh', 'surfcore', 'characters');
const REPO = REPO_ROOT;
const ARCHIVE = path.join(MEMORY_DIR, '_会话快照');

const localDate = (d = new Date()) => {
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => parts.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};

function charDirs() {
  return fs.readdirSync(CHAR_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('char-'))
    .map((d) => ({ name: d.name, dir: path.join(CHAR_ROOT, d.name, 'memory') }));
}

const date = localDate();
const destRoot = path.join(ARCHIVE, date);
fs.mkdirSync(destRoot, { recursive: true });

const copied = [];
function copyIf(src, destName) {
  if (!fs.existsSync(src)) return;
  const dest = path.join(destRoot, destName);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  copied.push({ file: destName, bytes: fs.statSync(dest).size });
}

// 1) 记忆卡原文档（生活 + 游戏 + inbox）
for (const c of charDirs()) {
  for (const f of ['memory-card.md', 'memory-card.json', 'memory-card-prompt-qq.md', 'memory-card-full.md', 'memory-inbox.jsonl', 'memory-card-game.md', 'memory-card-game-prompt.md']) {
    copyIf(path.join(c.dir, f), path.join(c.name, f));
  }
}

// 2) 当天日记（如果有）
copyIf(path.join(MEMORY_DIR, '日记', `${date}.md`), `日记-${date}.md`);

// 3) 游戏原始笔记
copyIf(path.join(REPO, 'state', 'game-notes.jsonl'), 'game-notes.jsonl');
copyIf(path.join(REPO, 'state', 'game-day-summaries.jsonl'), 'game-day-summaries.jsonl');

// 4) 桥接状态（会话索引/最近消息，用于还原“换会话前长什么样”）
copyIf(path.join(REPO, 'state', 'social-v2.json'), 'social-v2.json');

// 5) 快照说明
const note = [
  `# ${date} 换会话前快照`,
  '',
  `- 生成时间：${new Date().toLocaleString('zh-CN')}`,
  `- 目的：撕本子前的原文档留档（记忆卡、收件箱、日记、游戏笔记、桥接状态）`,
  `- 文件数：${copied.length}`,
  '',
  ...copied.map((c) => `- ${c.file}（${Math.round(c.bytes / 1024)} KB）`),
].join('\n');
fs.writeFileSync(path.join(destRoot, '_快照说明.md'), `${note}\n`, 'utf8');

console.log(`换会话快照：${copied.length} 个文件 → ${destRoot}`);

// 只保留最近 30 天的快照
const dirs = fs.readdirSync(ARCHIVE, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name)).map((d) => d.name).sort();
for (const old of dirs.slice(0, Math.max(0, dirs.length - 30))) {
  fs.rmSync(path.join(ARCHIVE, old), { recursive: true, force: true });
  console.log(`清理旧快照：${old}`);
}
