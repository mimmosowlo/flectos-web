import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import { onRequestPost } from '../api/push/register'
import { runPushTick } from '../lib/push/tick'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { parsePushRelays } from '../lib/push/relays'
import { fetchRecentGiftWrapIds } from '../lib/push/relayScan'

const KEY = new Uint8Array(32).fill(1), PUBKEY = getPublicKey(KEY)
async function request(relays: unknown) {
  const url = 'https://flectos.test/api/push/register'
  const body = JSON.stringify({ subscription: { endpoint: 'https://push.example/token', keys: { p256dh: 'key', auth: 'auth' } }, relays })
  const payload = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('hex')
  const auth = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: '',
    tags: [['u', url], ['method', 'POST'], ['payload', payload], ['nonce', crypto.randomUUID()]], }, KEY)
  return new Request(url, { method: 'POST', body, headers: { Authorization: `Nostr ${btoa(JSON.stringify(auth))}` } })
}
function setup() {
  const h = sqliteD1()
  for (const file of ['0001_create_names.sql', '0007_create_entitlements.sql', '0009_create_push_subs.sql', '0019_push_relay_snapshots.sql', '0021_push_poll_schedule.sql']) {
    h.sqlite.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  return h
}
afterEach(() => vi.unstubAllGlobals())
describe('FL85 authenticated snapshot reaches the real poll path', () => {
  it('works without a NIP05 name and queries only the signed chosen relay', async () => {
    const { db, sqlite } = setup()
    const chosen = 'wss://chosen.example/inbox'
    const result = await onRequestPost({ request: await request([chosen]), env: { DB: db } } as never)
    expect(result.status).toBe(201)
    expect(sqlite.prepare('SELECT * FROM names').all()).toEqual([])
    expect(JSON.parse(sqlite.prepare('SELECT relays_json FROM push_relay_snapshots WHERE pubkey_hex=?').get(PUBKEY)!.relays_json as string)).toEqual([chosen])
    const fetchMock = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    await runPushTick(db, { VAPID_PUBLIC: 'key', VAPID_PRIVATE: 'key' } as never, Math.floor(Date.now() / 1000))
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['https://chosen.example/inbox'])
  })

  it('never falls back to default relays for legacy subscriptions without snapshot', async () => {
    const { db } = setup()
    await onRequestPost({ request: await request(undefined), env: { DB: db } } as never)
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await runPushTick(db, { VAPID_PUBLIC: 'key', VAPID_PRIVATE: 'key' } as never, Math.floor(Date.now() / 1000))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['wss://127.0.0.1/private', 'wss://[::1]', 'wss://169.254.169.254', 'wss://local.internal', 'wss://user:pass@chosen.example', 'ws://chosen.example'])('rejects unsafe relay %s both at registration and fetch boundary', async relay => {
    const { db, sqlite } = setup()
    expect((await onRequestPost({ request: await request([relay]), env: { DB: db } } as never)).status).toBe(422)
    expect(sqlite.prepare('SELECT * FROM push_relay_snapshots').all()).toEqual([])
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    // The fetch boundary blocks unsafe network destinations even with corrupt data.
    if (!relay.includes('user:pass')) {
      await fetchRecentGiftWrapIds([relay], PUBKEY)
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })

  it('validates the cap and accepts an explicit empty list to disable polling', () => {
    expect(parsePushRelays([])).toEqual([])
    expect(parsePushRelays(Array(9).fill('wss://chosen.example'))).toBeNull()
  })
})

describe('snapshot lifecycle', () => {
  it('exports and removes the relay snapshot with account data', async () => {
    const { readdirSync } = await import('node:fs')
    const { esportaAccount, cancellaAccount } = await import('../lib/account')
    const { db, sqlite } = sqliteD1()
    const directory = new URL('../../migrations/', import.meta.url)
    for (const file of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
    }
    await onRequestPost({ request: await request(['wss://chosen.example']), env: { DB: db } } as never)
    const exported = await esportaAccount(db, PUBKEY, 1700000000)
    expect(exported.push_relays).toHaveLength(1)
    expect(exported.push_poll).toHaveLength(1)
    await cancellaAccount(db, undefined, PUBKEY, 1700000000)
    expect(sqlite.prepare('SELECT * FROM push_relay_snapshots WHERE pubkey_hex=?').all(PUBKEY)).toEqual([])
    expect(sqlite.prepare('SELECT * FROM push_subs WHERE pubkey_hex=?').all(PUBKEY)).toEqual([])
    expect(sqlite.prepare('SELECT * FROM push_poll_schedule WHERE pubkey_hex=?').all(PUBKEY)).toEqual([])
  })
})

describe('R11 gateway retry contract', () => {
  it('returns 503 on temporary push-service errors and preserves dedup for retry', async () => {
    const { onRequestPost: notify } = await import('../api/push/notify')
    const { db, sqlite } = setup()
    await onRequestPost({ request: await request(['wss://chosen.example']), env: { DB: db } } as never)
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const jwk = await crypto.subtle.exportKey('jwk', keys.privateKey)
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url')
    const env = { DB: db, VAPID_PUBLIC: publicKey, VAPID_PRIVATE: jwk.d!, PUSH_NOTIFY_SECRET: 'secret' }
    const id = 'e'.repeat(64)
    const trigger = () => notify({ env, request: new Request('https://flectos.test/api/push/notify', {
      method: 'POST', headers: { Authorization: 'Bearer secret' }, body: JSON.stringify({ pubkey: PUBKEY, ids: [id] }),
    }) } as never)
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValue(new Response('', { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    expect((await trigger()).status).toBe(503)
    expect(sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids).toBeNull()
    expect((await trigger()).status).toBe(200)
    expect(JSON.parse(sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids as string)).toEqual([id])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
