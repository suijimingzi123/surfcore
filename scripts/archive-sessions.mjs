// 归档指定的 DSH 会话（只从工作区列表里挪走，文件不动）。
// 用法：node scripts/archive-sessions.mjs session-xxx session-yyy
import { probeCookie, probeRpc } from './probe-auth.mjs'

const ids = process.argv.slice(2).filter((s) => /^session-[0-9a-f-]{8,}$/i.test(s))
if (!ids.length) {
  console.error('用法: node scripts/archive-sessions.mjs <session-id> [...]')
  process.exit(2)
}

const rpc = probeRpc(probeCookie())
let failed = 0
for (const id of ids) {
  try {
    const r = await rpc('workspace/archiveSession', { request: { sessionId: id } })
    if (r.ok) console.log(`✓ 已归档 ${id}`)
    else { failed += 1; console.log(`✗ ${id}: ${r.error?.code}: ${r.error?.message}`) }
  } catch (error) {
    failed += 1
    console.log(`✗ ${id}: ${error?.message ?? error}`)
  }
}
process.exit(failed ? 1 : 0)
