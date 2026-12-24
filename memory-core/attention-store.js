// SPDX-License-Identifier: MIT
// attention-store.js —— 注意力接收中心的落盘（2026-12-19）
// 状态文件：<repo>/state/attention-state.json（gitignored）；消息原文不进仓库。
import fs from 'node:fs';
import path from 'node:path';
import { createAttentionState, addItem } from './attention.js';

export function attentionStorePath(root) {
  return path.join(root, 'state', 'attention-state.json');
}

export function loadAttentionStore(root, now = Date.now()) {
  const p = attentionStorePath(root);
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const base = createAttentionState(now);
    return { ...base, ...raw, prefs: { ...base.prefs, ...(raw.prefs ?? {}) } };
  } catch {
    return createAttentionState(now);
  }
}

export function saveAttentionStore(root, state) {
  const p = attentionStorePath(root);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state, null, 2), 'utf8');
}

/** 把一条收到的消息放进接收箱（默认重要；同 id 去重）。同步落盘。 */
export function ingestIncoming(root, item, now = Date.now()) {
  const state = loadAttentionStore(root, now);
  const r = addItem(state, item, now);
  if (r.added) saveAttentionStore(root, state);
  return r;
}

/** 从 memory-inbox.jsonl 回填到接收箱（默认只读；apply 才写）。 */
export function ingestInboxFile(file, root, { apply = false, limit = 2000, now = Date.now() } = {}) {
  const state = loadAttentionStore(root, now);
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').trim().split('\n'); } catch { return { read: 0, added: 0, state }; }
  let read = 0, added = 0;
  for (const line of lines.slice(-limit)) {
    let it; try { it = JSON.parse(line); } catch { continue; }
    const text = String(it.text ?? '').trim();
    if (!text || it.isSelf === true) continue;
    read += 1;
    const id = String(it.messageId ?? it.id ?? '') || ('inbox-' + Buffer.from(`${it.at}|${it.senderId}|${text}`).toString('base64url').slice(0, 24));
    const r = addItem(state, {
      id, source: String(it.platform ?? 'qq'), channel: String(it.conversationKey ?? it.groupId ?? ''),
      senderId: String(it.senderId ?? ''), senderName: String(it.sender ?? ''), text,
      at: it.at ?? now, atSelf: it.atSelf === true || it.quoteSelf === true, isDirect: it.isOwner === true || it.private === true,
    }, now);
    if (r.added) added += 1;
  }
  if (apply) saveAttentionStore(root, state);
  return { read, added, state };
}
