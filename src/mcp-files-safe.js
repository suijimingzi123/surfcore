// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// 安全版文件 MCP（stdio）：把「主人指定的几个根目录」交给 QQ 里的她读写。
//
// 安全设计（顺序就是执行顺序，缺一条都别发布）：
// 1. **根目录白名单**：只允许 ROOTS 里的三个目录树；别的路径一律拒绝。
// 2. **真实路径校验**：用 realpath 解析（防 `..`、防符号链接跳到根外），
//    不存在的目标则解析"最深的已存在祖先"再拼回剩余段。
// 3. **不提供删除**：只读/写/改/建目录/改名移动。真要删，先移到 `_AI回收站/`（本文件也不做）。
// 4. **写前自动备份**：覆盖或编辑已有文件时，先把它复制到同级 `_AI备份/<名>.<时间戳>.bak`。
// 5. **尺寸上限**：读 20 万字节、列 300 条、搜 40 条命中 / 8MB 扫描，避免一次把上下文灌爆。
// 6. **编码**：按 UTF-8 读；检出 NUL 视为二进制直接拒绝。
import fs from 'node:fs';

import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

function resolveMemoryDir() {
  const env = process.env.SURFCORE_MEMORY_DIR;
  if (env) return env;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [path.join(home, '大肥鱼记忆'), 'D:\\大肥鱼记忆'];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const MEMORY_DIR = resolveMemoryDir();

/** 主人 2026-11-20 指定的三个目录：记忆、她的文件、老婆的小仓库。 */
const ROOTS = [
  MEMORY_DIR,
  'D:\\大肥鱼文件',
  'D:\\老婆的小仓库',
].map((p) => path.resolve(p));

const MAX_READ_BYTES = 200_000;
const MAX_LIST = 300;
const MAX_SEARCH_FILES = 4000;
const MAX_SEARCH_HITS = 40;
const MAX_SEARCH_BYTES = 8_000_000;
const MAX_WRITE_CHARS = 400_000;
const BACKUP_DIR = '_AI备份';

const lower = (s) => s.toLowerCase();
const norm = (s) => lower(path.resolve(s));

function insideRoot(realPath) {
  const p = norm(realPath);
  return ROOTS.some((root) => {
    const r = norm(root);
    return p === r || p.startsWith(r + path.sep.toLowerCase()) || p.startsWith(r + '/');
  });
}

/** 找出最深的已存在祖先（用于写新文件时做 realpath 校验）。 */
function deepestExisting(p) {
  let cur = path.resolve(p);
  for (let i = 0; i < 40; i += 1) {
    if (fs.existsSync(cur)) return cur;
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return cur;
}

/** 把用户给的路径解析成一个**确认在根内**的绝对路径；否则抛错。 */
function resolveSafe(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('路径为空');
  let abs;
  if (path.isAbsolute(raw)) {
    abs = path.resolve(raw);
  } else {
    // 相对路径：先按第一个根解析；若以某个根目录名开头（如 "大肥鱼文件/xx"）则按 D:\ 解析。
    const first = raw.split(/[\\/]/)[0];
    if (ROOTS.some((r) => lower(path.basename(r)) === lower(first))) {
      abs = path.resolve(path.parse(ROOTS[0]).root, raw);
    } else {
      abs = path.resolve(ROOTS[0], raw);
    }
  }
  const existing = deepestExisting(abs);
  let realExisting;
  try { realExisting = fs.realpathSync.native(existing); } catch { realExisting = existing; }
  // 用真实祖先 + 剩余段合成最终真实路径
  const rest = path.relative(existing, abs);
  const real = rest && !rest.startsWith('..') ? path.resolve(realExisting, rest) : realExisting;
  if (!insideRoot(real)) {
    throw new Error(`拒绝：${input} 不在允许的三个目录里（${ROOTS.join(' / ')}）`);
  }
  return real;
}

function isBinary(buf) {
  const n = Math.min(buf.length, 4096);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}

function sizeOf(p) {
  try { return fs.statSync(p).size; } catch { return null; }
}

function backupIfExists(file) {
  if (!fs.existsSync(file)) return null;
  const dir = path.join(path.dirname(file), BACKUP_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `${path.basename(file)}.${stamp}.bak`);
  fs.copyFileSync(file, dest);
  return dest;
}

function listDir(dir, { recursive = false, max = MAX_LIST } = {}) {
  const out = [];
  const walk = (d, depth) => {
    if (out.length >= max) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { out.push({ path: d, error: String(e?.message ?? e) }); return; }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= max) return;
      const full = path.join(d, e.name);
      let st = null;
      try { st = fs.statSync(full); } catch {}
      out.push({
        path: full,
        name: e.name,
        type: e.isDirectory() ? 'dir' : 'file',
        size: e.isDirectory() ? null : (st?.size ?? null),
        mtime: st ? new Date(st.mtimeMs).toISOString() : null,
      });
      if (recursive && e.isDirectory() && depth < 3) walk(full, depth + 1);
    }
  };
  walk(dir, 0);
  return out;
}

const server = new McpServer({ name: 'files-safe', version: '0.1.0' });

server.tool(
  'files_roots',
  '列出允许访问的根目录（只有这三个，其他路径会被拒绝）。',
  {},
  async () => ({ content: [{ type: 'text', text: JSON.stringify({ roots: ROOTS }, null, 2) }] })
);

server.tool(
  'files_list',
  '列目录。path 可省略（默认第一个根）。recursive 最多往下 3 层，单次最多 300 条。',
  {
    path: z.string().optional().describe('要列出的目录；省略则列第一个根'),
    recursive: z.boolean().optional().describe('是否递归（最多 3 层）'),
  },
  async ({ path: p, recursive }) => {
    try {
      const dir = p ? resolveSafe(p) : ROOTS[0];
      if (!fs.existsSync(dir)) throw new Error(`目录不存在：${dir}`);
      const entries = listDir(dir, { recursive: recursive === true });
      return { content: [{ type: 'text', text: JSON.stringify({ dir, count: entries.length, entries }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `列目录失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_read',
  '读文本文件（UTF-8）。offset 为字符偏移，maxChars 默认 20000、上限 100000。二进制文件会被拒绝。',
  {
    path: z.string().describe('文件路径（必须在允许的根内）'),
    offset: z.number().optional().describe('从第几个字符开始（默认 0）'),
    maxChars: z.number().optional().describe('最多读多少字符（默认 20000，上限 100000）'),
  },
  async ({ path: p, offset, maxChars }) => {
    try {
      const file = resolveSafe(p);
      if (!fs.existsSync(file)) throw new Error(`文件不存在：${file}`);
      const st = fs.statSync(file);
      if (st.isDirectory()) throw new Error('这是个目录，用 files_list');
      const buf = fs.readFileSync(file);
      if (isBinary(buf)) throw new Error('这是二进制文件（读文本请换别的文件）');
      const text = buf.toString('utf8');
      const start = Math.max(0, Number(offset) || 0);
      const take = Math.min(100_000, Math.max(1, Number(maxChars) || 20_000));
      const slice = text.slice(start, start + take);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ file, totalChars: text.length, offset: start, returned: slice.length, truncated: start + slice.length < text.length, text: slice }, null, 2),
        }],
      };
    } catch (error) {
      return { content: [{ type: 'text', text: `读文件失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_write',
  '写文本文件（UTF-8）。append=true 追加，否则整体覆盖；覆盖前会自动备份到同级的 _AI备份/。会自动建父目录。',
  {
    path: z.string().describe('目标文件路径（必须在允许的根内）'),
    content: z.string().describe('要写入的文本'),
    append: z.boolean().optional().describe('是否追加（默认 false=覆盖）'),
  },
  async ({ path: p, content, append }) => {
    try {
      const file = resolveSafe(p);
      const text = String(content ?? '');
      if (text.length > MAX_WRITE_CHARS) throw new Error(`内容太长（${text.length} 字符 > ${MAX_WRITE_CHARS}），请分段写`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const backup = append ? null : backupIfExists(file);
      if (append) fs.appendFileSync(file, text, 'utf8');
      else fs.writeFileSync(file, text, 'utf8');
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, file, mode: append ? 'append' : 'overwrite', bytes: Buffer.byteLength(text, 'utf8'), backup }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `写文件失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_edit',
  '按字面替换改文件（先备份）。old 必须唯一命中，除非 all=true。',
  {
    path: z.string().describe('文件路径'),
    old: z.string().describe('要替换掉的原文（字面匹配）'),
    new: z.string().describe('替换成什么'),
    all: z.boolean().optional().describe('是否替换全部（默认 false，要求唯一命中）'),
  },
  async ({ path: p, old: o, new: n, all }) => {
    try {
      const file = resolveSafe(p);
      if (!fs.existsSync(file)) throw new Error(`文件不存在：${file}`);
      const text = fs.readFileSync(file, 'utf8');
      const needle = String(o ?? '');
      if (!needle) throw new Error('old 不能为空');
      const hits = text.split(needle).length - 1;
      if (hits === 0) throw new Error('old 在文件里没找到');
      if (hits > 1 && all !== true) throw new Error(`old 命中了 ${hits} 处，加 all=true 才全部替换`);
      const backup = backupIfExists(file);
      const next = all === true ? text.split(needle).join(String(n ?? '')) : text.replace(needle, String(n ?? ''));
      fs.writeFileSync(file, next, 'utf8');
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, file, replaced: all === true ? hits : 1, backup }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `改文件失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_search',
  '在允许的根内按正则搜文本（最多 40 条命中）。适合"我记得这里写过…"找文件。',
  {
    pattern: z.string().describe('正则（大小写不敏感）'),
    path: z.string().optional().describe('限定某个子目录（默认搜全部三个根）'),
    nameFilter: z.string().optional().describe('只搜文件名含这个词的文件'),
  },
  async ({ pattern, path: p, nameFilter }) => {
    try {
      const re = new RegExp(String(pattern ?? ''), 'i');
      const bases = p ? [resolveSafe(p)] : [...ROOTS];
      const hits = [];
      let scannedFiles = 0;
      let scannedBytes = 0;
      const skipped = [];
      const walk = (dir, depth) => {
        if (hits.length >= MAX_SEARCH_HITS || scannedFiles >= MAX_SEARCH_FILES || scannedBytes >= MAX_SEARCH_BYTES || depth > 6) return;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (hits.length >= MAX_SEARCH_HITS || scannedFiles >= MAX_SEARCH_FILES || scannedBytes >= MAX_SEARCH_BYTES) return;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (e.name === '_AI备份' || e.name === 'node_modules' || e.name.startsWith('.')) continue;
            walk(full, depth + 1);
            continue;
          }
          if (!/\.(md|txt|json|jsonl|js|mjs|cjs|ts|yml|yaml|log|ps1|cmd|bat|html|css|csv)$/i.test(e.name)) continue;
          if (nameFilter && !e.name.toLowerCase().includes(String(nameFilter).toLowerCase())) continue;
          const size = sizeOf(full) ?? 0;
          if (size > 2_000_000) { skipped.push(full); continue; }
          let text = '';
          try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
          scannedFiles += 1;
          scannedBytes += size;
          const lines = text.split('\n');
          for (let i = 0; i < lines.length; i += 1) {
            if (re.test(lines[i])) {
              hits.push({ file: full, line: i + 1, text: lines[i].trim().slice(0, 200) });
              if (hits.length >= MAX_SEARCH_HITS) break;
            }
          }
        }
      };
      for (const b of bases) walk(b, 0);
      return { content: [{ type: 'text', text: JSON.stringify({ pattern, scannedFiles, hits: hits.length, skippedLarge: skipped.length, results: hits }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `搜索失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_mkdir',
  '建目录（会在允许的根内，自动建父级）。',
  { path: z.string().describe('要建的目录') },
  async ({ path: p }) => {
    try {
      const dir = resolveSafe(p);
      fs.mkdirSync(dir, { recursive: true });
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, dir }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `建目录失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'files_move',
  '改名或移动（from 和 to 都必须在这三个根内）。目标已存在时会拒绝，不会覆盖。',
  {
    from: z.string().describe('源路径'),
    to: z.string().describe('目标路径'),
  },
  async ({ from, to }) => {
    try {
      const src = resolveSafe(from);
      const dst = resolveSafe(to);
      if (!fs.existsSync(src)) throw new Error(`源不存在：${src}`);
      if (fs.existsSync(dst)) throw new Error(`目标已存在，拒绝覆盖：${dst}`);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(src, dst);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, from: src, to: dst }, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `移动失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

await server.connect(new StdioServerTransport());
