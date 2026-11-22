import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// Fixed loopback target; this check must never emit a payment request remotely.
const results = []
for (const route of ['/api/entitlement/reserve', '/api/entitlement/renew', '/api/nip05/reserve', '/api/nip05/renew']) {
  const response = await fetch('http://127.0.0.1:4189' + route, { method: 'POST', body: 'not-json', signal: AbortSignal.timeout(10000) })
  const body = await response.json()
  assert.equal(response.status, 503)
  assert.equal(body.error, 'INVOICE_CREATION_PAUSED')
  assert.equal(response.headers.get('retry-after'), '120')
  results.push({ route, status: response.status, retryAfter: response.headers.get('retry-after'), body })
}
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ syntheticLocalOnly: true, results }, null, 2) + '\n', { flag: 'wx' })
console.log('4/4 local invoice routes paused: HTTP 503, INVOICE_CREATION_PAUSED, Retry-After 120')
