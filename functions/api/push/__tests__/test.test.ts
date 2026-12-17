import { describe, it, expect, vi, beforeEach } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { onRequestPost } from '../test'
import * as fcmMod from '../../../lib/push/fcm'
import * as webpushMod from '../../../lib/push/webpush'
import type { Env } from '../../../lib/db'

function signedReq(bodyObj: unknown, sk = generateSecretKey()): Request {
  const url = 'https://flectos.com/api/push/test'
  const body = JSON.stringify(bodyObj)
  const payload = bytesToHex(sha256(new TextEncoder().encode(body)))
  const ev = finalizeEvent({
    kind: 27235,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['u', url], ['method', 'POST'], ['payload', payload]],
    content: '',
  }, sk)
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(ev))}` },
    body,
  })
}

function makeFakeDb(registered: Set<string>) {
  const seenAuth = new Set<string>()
  const counts = new Map<string, number>()
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              if (sql.includes('INSERT INTO used_auth_events')) {
                const id = String(args[0])
                const fresh = !seenAuth.has(id)
                seenAuth.add(id)
                return { success: fresh, meta: { changes: fresh ? 1 : 0 } }
              }
              if (sql.includes('INSERT INTO rate_limit_log')) {
                const k = `${args[0]}:${args[1]}`
                counts.set(k, (counts.get(k) ?? 0) + 1)
                return { success: true, meta: { changes: 1 } }
              }
              return { success: true, meta: { changes: 1 } }
            },
            async first<T>(): Promise<T | null> {
              if (sql.includes('FROM push_subs')) {
                const key = `${args[0]}|${args[1]}`
                return registered.has(key) ? ({ endpoint: args[1] } as T) : null
              }
              return null
            },
            async all() { return { results: [] } },
          }
        },
      }
    },
  } as unknown as D1Database
}

const fakeFcmJson = JSON.stringify({
  project_id: 'flectos-test-proj',
  client_email: 'fcm@flectos-test-proj.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
})

describe('POST /api/push/test', () => {
  beforeEach(() => { vi.restoreAllMocks() })

  it('rifiuta con 404 un endpoint non registrato per la pubkey', async () => {
    const sk = generateSecretKey()
    const env = { DB: makeFakeDb(new Set()), FCM_SERVICE_ACCOUNT: fakeFcmJson } as unknown as Env
    const res = await onRequestPost({
      request: signedReq({ endpoint: 'fcm:' + 'a'.repeat(40) }, sk),
      env,
      waitUntil: () => {},
    } as Parameters<typeof onRequestPost>[0])
    expect(res.status).toBe(404)
  })

  it('invia subito la sveglia FCM con topic flectos-test (delaySec=0)', async () => {
    const sk = generateSecretKey()
    const ep = 'fcm:' + 'b'.repeat(40)
    const req = signedReq({ endpoint: ep, delaySec: 0 }, sk)
    const pubkey = JSON.parse(atob(req.headers.get('Authorization')!.slice(6))).pubkey
    const sendSpy = vi.spyOn(fcmMod, 'sendFcmWake').mockResolvedValue({ ok: true, status: 200, gone: false })

    const env = { DB: makeFakeDb(new Set([`${pubkey}|${ep}`])), FCM_SERVICE_ACCOUNT: fakeFcmJson } as unknown as Env
    const res = await onRequestPost({
      request: req,
      env,
      waitUntil: () => {},
    } as Parameters<typeof onRequestPost>[0])

    expect(res.status).toBe(200)
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(sendSpy.mock.calls[0][4]).toBe('flectos-test')
  })

  it('pianifica via waitUntil quando delaySec > 0 e risponde 202', async () => {
    const sk = generateSecretKey()
    const ep = 'https://push.example/sub/123'
    const req = signedReq({ endpoint: ep, delaySec: 5 }, sk)
    const pubkey = JSON.parse(atob(req.headers.get('Authorization')!.slice(6))).pubkey
    vi.spyOn(webpushMod, 'sendEmptyWebPush').mockResolvedValue({ ok: true, status: 201, gone: false })

    const scheduled: Promise<unknown>[] = []
    const env = {
      DB: makeFakeDb(new Set([`${pubkey}|${ep}`])),
      VAPID_PUBLIC: 'pub',
      VAPID_PRIVATE: 'priv',
    } as unknown as Env
    const res = await onRequestPost({
      request: req,
      env,
      waitUntil: (p: Promise<unknown>) => { scheduled.push(p) },
    } as Parameters<typeof onRequestPost>[0])

    expect(res.status).toBe(202)
    const body = await res.json() as { ok: boolean; scheduled: boolean; delaySec: number }
    expect(body).toEqual({ ok: true, scheduled: true, delaySec: 5 })
    expect(scheduled).toHaveLength(1)
  })
})
