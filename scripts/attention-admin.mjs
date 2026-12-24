// SPDX-License-Identifier: MIT
// attention-admin.mjs —— 注意力接收箱管理（2026-12-19）
// 用法：node scripts/attention-admin.mjs [--ingest] [--apply] [--list]
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ingestInboxFile, loadAttentionStore, attentionStorePath } from '../memory-core/attention-store.js';
import { stats } from '../memory-core/attention.js';
import { characterMemoryFiles } from '../src/platform/character-store.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const inbox = process.env.SURFCORE_INBOX || characterMemoryFiles().inbox;
if (args.includes('--ingest')) {
  const apply = args.includes('--apply');
  const r = ingestInboxFile(inbox, REPO, { apply });
  console.log(`inbox 读到 ${r.read} 条，新进接收箱 ${r.added} 条${apply ? '（已写）' : '（dry-run，加 --apply 才写）'}`);
  console.log('存储：' + attentionStorePath(REPO));
}
if (args.includes('--list') || !args.includes('--ingest')) {
  const s = loadAttentionStore(REPO);
  console.log('统计：', JSON.stringify(stats(s)));
  for (const it of (s.items || []).slice(-15).reverse()) {
    console.log(' ', it.receivedAt.slice(5, 16), 'tier=' + it.tier, it.state, '[' + (it.channel || it.source) + ']', String(it.senderName || it.senderId || '').slice(0, 10), '|', String(it.text || '').slice(0, 50));
  }
}
