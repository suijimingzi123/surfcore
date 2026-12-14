import { discoverDshSessionCookie } from '../src/dsh-client.js'

const base = process.env.DSH_WEB_URL || 'http://127.0.0.1:54181'
const cookie = discoverDshSessionCookie(base)
console.log('cookie:', cookie ? 'ok' : '(none)')
const res = await fetch(`${base}/api/account/getBalance`, {
  method: 'POST',
  headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify({
    type: 'client-request',
    rpcId: `bal-${Date.now()}`,
    method: 'account/getBalance',
    payload: { args: { client: { version: '1', locale: 'zh-CN', timezoneOffsetSeconds: 8 * 3600 } } },
  }),
})
const body = await res.json().catch(() => null)
const result = body?.result
if (!result?.ok) { console.log('RPC 失败:', JSON.stringify(result?.error ?? body).slice(0, 300)); process.exit(1) }
const cny = (result.value.value ?? []).find((w) => w.currency === 'CNY')?.balance
console.log('raw:', JSON.stringify(result.value, null, 1).slice(0, 800));console.log('status:', result.value.status, ' CNY:', cny)

