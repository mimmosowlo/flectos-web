// Local runtime regression for stored NIP-01 filtering, per-filter limits and live delivery.
import assert from 'node:assert/strict'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'
const port = process.argv[2] || '8787'
if (!/^\d+$/.test(port)) throw new Error('Expected localhost port')
const key = hexToBytes('1'.repeat(64)), pubkey = getPublicKey(key)
const relay = `http://127.0.0.1:${port}/${pubkey}`
const ws = new WebSocket(relay.replace('http:', 'ws:')), messages = [], waiters = []
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data); messages.push(message)
  for (const waiter of [...waiters]) if (waiter.predicate(message)) {
    clearTimeout(waiter.timer); waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(message)
  }
}
const send = message => ws.send(JSON.stringify(message))
const next = (predicate, backlog = false) => new Promise((resolve, reject) => {
  if (backlog) { const found = messages.find(predicate); if (found) return resolve(found) }
  const waiter = { predicate, resolve, timer: setTimeout(() => reject(new Error('Protocol timeout')), 5000) }
  waiters.push(waiter)
})
let passed = 0
const check = (name, action) => { action(); passed++; console.log('OK', name) }
try {
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  const challenge = await next(m => m[0] === 'AUTH', true)
  const now = Math.floor(Date.now() / 1000), run = crypto.randomUUID()
  const auth = finalizeEvent({ kind: 22242, created_at: now, content: '',
    tags: [['relay', relay], ['challenge', challenge[1]]] }, key)
  send(['AUTH', auth])
  assert.equal((await next(m => m[0] === 'OK' && m[1] === auth.id, true))[2], true)
  async function put(label, created_at) {
    const event = finalizeEvent({ kind: 1059, created_at, content: label,
      tags: [['p', pubkey], ['t', run], ['d', label]] }, key)
    send(['EVENT', event])
    assert.equal((await next(m => m[0] === 'OK' && m[1] === event.id, true))[2], true)
    return event
  }
  const old = await put('old', now - 60), a = await put('a', now - 10), b = await put('b', now - 10)
  let serial = 0
  async function query(...filters) {
    const id = 'query-' + (++serial), start = messages.length
    send(['REQ', id, ...filters])
    await next(m => m[0] === 'EOSE' && m[1] === id, true)
    const events = messages.slice(start).filter(m => m[0] === 'EVENT' && m[1] === id).map(m => m[2])
    send(['CLOSE', id])
    return events
  }
  const one = await query({ '#t': [run], limit: 1 })
  check('limit 1 returns the newest matching event with lexical tie ordering', () =>
    assert.deepEqual(one.map(e => e.id), [a.id, b.id].sort().slice(0, 1)))
  const union = await query({ '#t': [run], '#d': ['a'], limit: 1 }, { '#t': [run], '#d': ['b'], limit: 1 })
  check('per-filter limits are unioned without duplicate events', () =>
    assert.deepEqual(union.map(e => e.id), [a.id, b.id].sort()))
  const window = await query({ '#t': [run], since: now - 60, until: now - 60 })
  check('since and until are inclusive and tags filter stored results', () =>
    assert.deepEqual(window.map(e => e.id), [old.id]))
  const none = await query({ '#t': [run], '#d': ["' OR 1=1 --"] })
  check('tag values remain bound data', () => assert.deepEqual(none, []))
  const many = await query({ '#t': [run], '#d': [...Array.from({length:120},(_,i)=>`missing-${i}`),'old'], limit:1 })
  check('large tag arrays exceed 100 values without exceeding SQLite binding limits or truncating the match',()=>
    assert.deepEqual(many.map(e=>e.id),[old.id]))
  const manyFilters=await query(...Array.from({length:26},()=>({'#t':[run],limit:1})))
  check('multi-filter unions stay within the runtime binding limit',()=>
    assert.deepEqual(manyFilters.map(e=>e.id),[a.id,b.id].sort().slice(0,1)))
  const start = messages.length
  send(['REQ', 'live-only', { '#t': [run], limit: 0 }])
  await next(m => m[0] === 'EOSE' && m[1] === 'live-only', true)
  check('limit 0 returns no stored events', () =>
    assert.equal(messages.slice(start).filter(m => m[0] === 'EVENT' && m[1] === 'live-only').length, 0))
  const live = await put('live', now)
  await next(m => m[0] === 'EVENT' && m[1] === 'live-only' && m[2].id === live.id, true)
  check('limit 0 subscription still receives future events', () => {})
  console.log(`${passed} query runtime checks passed`)
} finally {
  for (const waiter of waiters) clearTimeout(waiter.timer)
  ws.close()
}
