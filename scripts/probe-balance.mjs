// 探测 DSH 的 account/getBalance —— 看能不能拿到平台钱包余额。
// 用法：node scripts/probe-balance.mjs
import { probeCookie, probeRpc } from './probe-auth.mjs'

const rpc = probeRpc(probeCookie())
const sh = (r, n = 600) => (r.ok ? JSON.stringify(r.value).slice(0, n) : `${r.error.code}: ${r.error.message}`)

const attempts = [
  ['client 完整元数据', { client: { version: '1', locale: 'zh-CN', timezoneOffsetSeconds: 28800 } }],
]

for (const [label, payload] of attempts) {
  console.log(`\n=== account/getBalance · ${label} ===`)
  try {
    console.log('  ', sh(await rpc('account/getBalance', payload), 800))
  } catch (error) {
    console.log('  异常:', error?.message ?? error)
  }
}
