// Local-only protocol regression: real workerd, WebSockets and signed events.
// Run against a seeded wrangler dev inbox, like inbox-e2e.mjs. No production URL.
import assert from 'node:assert/strict'
import { getPublicKey, finalizeEvent, generateSecretKey } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'
const port = process.argv[2] || '8787'
if (!/^\d+$/.test(port)) throw new Error('Expected localhost port')
const secret = hexToBytes('1'.repeat(64)), pubkey = getPublicKey(secret)
const relay = `http://127.0.0.1:${port}/${pubkey}`
const ws = new WebSocket(relay.replace('http:', 'ws:'))
const messages = [], waiters = []
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data); messages.push(message)
  for (const w of [...waiters]) if (w.predicate(message)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(message) }
}
const send = message => ws.send(JSON.stringify(message))
const next = (predicate, backlog = false) => new Promise((resolve, reject) => {
  if (backlog) { const old = messages.find(predicate); if (old) return resolve(old) }
  const w = { predicate, resolve, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('Protocol response timeout')) }, 5000) }; waiters.push(w)
})
let passed = 0
function check(label, fn) { fn(); console.log('OK', label); passed++ }
try {
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  const challenge = await next(m => m[0] === 'AUTH', true)
  let reply = next(m => m[0] === 'CLOSED' && m[1] === 'budget'); send(['BUDGET'])
  const noBudget = await reply
  check('BUDGET requires authentication', () => assert.match(noBudget[2], /auth-required/))
  reply = next(m => m[0] === 'CLOSED' && m[1] === 'cleanup'); send(['CLEANUP_SCAN', ''])
  const noScan = await reply
  check('CLEANUP_SCAN requires authentication', () => assert.match(noScan[2], /auth-required/))
  const auth = finalizeEvent({ kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [['relay', relay], ['challenge', challenge[1]]], content: '' }, secret)
  reply = next(m => m[0] === 'OK' && m[1] === auth.id); send(['AUTH', auth]); assert.equal((await reply)[2], true)
  reply = next(m => m[0] === 'OK' && m[1] === 'purge'); send(['PURGE'])
  const noPurge = await reply
  check('legacy unselected PURGE is refused', () => assert.equal(noPurge[2], false))
  reply = next(m => m[0] === 'BUDGET'); send(['BUDGET']); const budget = (await reply)[1]
  check('authenticated BUDGET has numeric occupancy', () => assert.equal(typeof budget.used, 'number'))
  const events = [1, 2].map(i => finalizeEvent({ kind: 1059, created_at: Math.floor(Date.now() / 1000), tags: [['p', pubkey]], content: `synthetic-cleanup-${i}` }, generateSecretKey()))
  for (const e of events) { reply = next(m => m[0] === 'OK' && m[1] === e.id); send(['EVENT', e]); assert.equal((await reply)[2], true) }
  async function scan() {
    let cursor = '', all = []
    for (let page = 0; page < 1000; page++) {
      const response = next(m => m[0] === 'CLEANUP_SCAN'); send(['CLEANUP_SCAN', cursor]); const data = (await response)[1]
      all.push(...data.events); if (data.done) return all
      assert.ok(data.cursor > cursor); cursor = data.cursor
    }
    throw new Error('Unexpected scan overflow')
  }
  const before = await scan()
  check('authenticated scan includes both ephemeral-author events', () => { for (const e of events) assert.ok(before.some(r => r.id === e.id)) })
  reply = next(m => m[0] === 'OK' && m[1] === 'purge'); send(['PURGE', [events[0].id]])
  const purged = await reply
  check('selected PURGE deletes exactly one ID', () => { assert.equal(purged[2], true); assert.equal(purged[3], 'purged: 1') })
  const after = await scan()
  check('other events and stored history survive selected cleanup', () => { assert.ok(!after.some(r => r.id === events[0].id)); assert.ok(after.some(r => r.id === events[1].id)); assert.equal(after.length, before.length - 1) })
  // Remove only this test's surviving synthetic event.
  reply = next(m => m[0] === 'OK' && m[1] === 'purge'); send(['PURGE', [events[1].id]]); assert.equal((await reply)[2], true)
  console.log(`${passed}/${passed} checks passed`)
} finally { ws.close(); for (const w of waiters) clearTimeout(w.timer) }
