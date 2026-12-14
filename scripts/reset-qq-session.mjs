#!/usr/bin/env node
/**
 * reset-qq-session.mjs —— 一眼看现在 QQ 各会话映射到哪个 DSH 会话，需要时一键重置。
 *
 * 为什么要有它（2026-12-02）：私聊会话历史长到 ~272KB 后，DSH 组装请求时按大小截断，
 * 正好把一段中文的 `\uXXXX` 转义切成半个 → 服务端判 JSON 非法 → 该会话**每轮都失败**
 * （报错 `unexpected end of hex escape at ... messages[64]`），且重试无用（截断点是固定的）。
 * 处置就是把这个会话**换本子**：删掉映射，下一条消息会建全新会话。
 *
 * 用法：
 *   node scripts/reset-qq-session.mjs                # 只列出当前映射
 *   node scripts/reset-qq-session.mjs private:100001
 *   node scripts/reset-qq-session.mjs --all          # 全部重置（群 + 私聊）
 *   node scripts/reset-qq-session.mjs private:xxx --dry
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SESSIONS_FILE = path.join(ROOT, 'state', 'sessions.json');
const CONFIG_FILE = path.join(ROOT, 'config.json');

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const ALL = argv.includes('--all');
const keys = argv.filter((a) => !a.startsWith('--'));

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function consoleBase() {
  const cfg = readJson(CONFIG_FILE) ?? {};
  const port = Number(cfg.consolePort) || 3100;
  return { url: `http://127.0.0.1:${port}`, token: String(cfg.consoleToken ?? '') };
}

const state = readJson(SESSIONS_FILE) ?? { sessions: {} };
const map = state.sessions ?? {};
const all = Object.keys(map);

if (!all.length) {
  console.log('当前没有映射任何会话（state/sessions.json 里 sessions 为空）。');
  process.exit(0);
}

console.log(`当前映射（${all.length} 个）：`);
for (const k of all) console.log(`  ${k.padEnd(24)} → ${map[k]}`);

const targets = ALL ? all : keys;
if (!targets.length) {
  console.log('\n只查看。要重置：node scripts/reset-qq-session.mjs <key>  或  --all');
  process.exit(0);
}

const bad = targets.filter((k) => !map[k]);
if (bad.length) {
  console.error(`\n这些 key 不存在：${bad.join(', ')}`);
  process.exit(2);
}

const { url, token } = consoleBase();
if (!token) {
  console.error('\nconfig.json 里没有 consoleToken，无法调用桥接。');
  process.exit(1);
}

let failed = 0;
for (const key of targets) {
  const old = map[key];
  if (DRY) {
    console.log(`\n[dry] 会重置 ${key}（原 ${old}）`);
    continue;
  }
  try {
    const res = await fetch(`${url}/api/session/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-console-token': token },
      body: JSON.stringify({ key }),
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok === false) {
      failed += 1;
      console.error(`\n✗ ${key} 重置失败：${body?.error ?? `HTTP ${res.status}`}`);
      continue;
    }
    console.log(`\n✓ ${key} 已重置（旧会话 ${body?.archived ?? old} 已归档，日志保留）`);
    console.log('  下一条消息会建全新会话；旧会话的日志在 ~/.dsh/sessions/ 里没被删。');
  } catch (error) {
    failed += 1;
    console.error(`\n✗ ${key} 重置失败：${error?.message ?? error}（桥接控制台没开？）`);
  }
}

process.exit(failed ? 1 : 0);
