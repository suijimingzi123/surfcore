// 一次性清理：把「QQ 黑话学习」工作区里除当前在用之外的会话全部归档。
import fs from 'node:fs'
import { probeCookie, probeRpc } from './probe-auth.mjs'
import path from 'node:path';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

const WS_FILE = path.join(HOME_DIR, ".dsh//storages//workspace.json")
const KEEP = new Set((process.env.SLANG_KEEP || 'session-9801ace2-76d1-4107-8f2a-bbe701fe779c').split(','))
const ws = JSON.parse(fs.readFileSync(WS_FILE, 'utf8'))
const target = Object.values(ws.tables.workspaces).find((w) => String(w.title ?? '').includes('黑话'))
if (!target) { console.error('没找到黑话工作区'); process.exit(2) }

const ids = (target.sessionIds ?? []).filter((id) => !KEEP.has(id))
console.log(`黑话工作区共 ${target.sessionIds.length} 个会话，保留 ${target.sessionIds.length - ids.length} 个，待归档 ${ids.length} 个`)

const rpc = probeRpc(probeCookie())
let ok = 0
let failed = 0
for (const id of ids) {
  try {
    const r = await rpc('workspace/archiveSession', { request: { sessionId: id } })
    if (r.ok) ok += 1
    else { failed += 1; if (failed <= 3) console.log(`  ✗ ${id}: ${r.error?.code}`) }
  } catch (error) {
    failed += 1
    if (failed <= 3) console.log(`  ✗ ${id}: ${error?.message ?? error}`)
  }
}
console.log(`完成：成功 ${ok}，失败 ${failed}`)
process.exit(failed ? 1 : 0)
