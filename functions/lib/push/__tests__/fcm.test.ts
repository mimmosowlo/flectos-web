// Sveglia FCM per l'app Android Play. Si prova cio' che, se sbagliato, rompe le
// notifiche in silenzio: la firma del JWT verso Google, la forma del messaggio
// (solo data, niente contenuto), quali errori cancellano il dispositivo e quali
// no, e che le righe `fcm:` non finiscano mai nel mittente Web Push.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { sqliteD1 } from '../../__tests__/sqliteDb'
import {
  _resetFcmTokenCache, parseFcmConfig, parseFcmToken, sendFcmWake, signGoogleJwt, type FcmConfig,
} from '../fcm'

const mocks = vi.hoisted(() => ({ webpush: vi.fn() }))
vi.mock('../webpush', () => ({ sendEmptyWebPush: mocks.webpush }))
import { pushToDevices, loadDevicesForPubkey } from '../tick'

const NOW = 1_800_000_000
const TOKEN = 'dGVzdC10b2tlbg:APA91b' + 'x'.repeat(140)

function b64(bytes: ArrayBuffer): string {
  let s = ''
  const b = new Uint8Array(bytes)
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s)
}
function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

async function genAccount(): Promise<{ cfg: FcmConfig; publicKey: CryptoKey; json: string }> {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify'],
  ) as CryptoKeyPair
  const der = b64(await crypto.subtle.exportKey('pkcs8', kp.privateKey) as ArrayBuffer)
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`
  const json = JSON.stringify({ type: 'service_account', project_id: 'flectos-test', client_email: 'push@flectos-test.iam.gserviceaccount.com', private_key: pem })
  return { cfg: parseFcmConfig(json)!, publicKey: kp.publicKey, json }
}

/** fetch finto: risponde al token OAuth e poi con `send` a messages:send. */
function mockFetch(send: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'ya29.test', expires_in: 3600 })
    return send()
  }))
  return calls
}

afterEach(() => { vi.unstubAllGlobals(); _resetFcmTokenCache(); mocks.webpush.mockReset() })

describe('configurazione e token', () => {
  it('legge il JSON del service account e rifiuta quelli incompleti', async () => {
    const { cfg } = await genAccount()
    expect(cfg.projectId).toBe('flectos-test')
    expect(parseFcmConfig(undefined)).toBeNull()
    expect(parseFcmConfig('non json')).toBeNull()
    expect(parseFcmConfig(JSON.stringify({ project_id: 'x' }))).toBeNull()
  })

  it('accetta token FCM plausibili e niente altro', () => {
    expect(parseFcmToken(TOKEN)).toBe(TOKEN)
    for (const bad of ['', 'corto', 'https://evil.example/' + 'x'.repeat(40), 'a b'.repeat(20), 42, null]) {
      expect(parseFcmToken(bad)).toBeNull()
    }
  })
})

describe('signGoogleJwt', () => {
  it('firma RS256 verificabile con i claim che Google pretende', async () => {
    const { cfg, publicKey } = await genAccount()
    const [h, c, s] = (await signGoogleJwt(cfg, NOW)).split('.')
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, fromB64url(s), new TextEncoder().encode(`${h}.${c}`))
    expect(ok).toBe(true)
    expect(JSON.parse(new TextDecoder().decode(fromB64url(c)))).toEqual({
      iss: cfg.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token', iat: NOW, exp: NOW + 3600,
    })
  })
})

describe('sendFcmWake', () => {
  it('manda solo una sveglia: data senza contenuto, priorita\' alta, collapse', async () => {
    const { cfg } = await genAccount()
    const calls = mockFetch(() => Response.json({ name: 'projects/flectos-test/messages/1' }))
    const r = await sendFcmWake('fcm:' + TOKEN, cfg, NOW)
    expect(r).toEqual({ ok: true, status: 200, gone: false })
    const send = calls.find((c) => c.url.includes('messages:send'))!
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/flectos-test/messages:send')
    expect((send.init.headers as Record<string, string>).Authorization).toBe('Bearer ya29.test')
    expect(JSON.parse(send.init.body as string)).toEqual({
      message: { token: TOKEN, data: { t: 'm' }, android: { priority: 'HIGH', ttl: '86400s', collapse_key: 'flectos-wake' } },
    })
  })

  it('le chiamate hanno TTL corto e un tipo diverso', async () => {
    const { cfg } = await genAccount()
    const calls = mockFetch(() => Response.json({}))
    await sendFcmWake('fcm:' + TOKEN, cfg, NOW, 45, 'flectos-call')
    const body = JSON.parse(calls.find((c) => c.url.includes('messages:send'))!.init.body as string)
    expect(body.message.data).toEqual({ t: 'c' })
    expect(body.message.android).toMatchObject({ ttl: '45s', collapse_key: 'flectos-call' })
  })

  it('riusa l\'access token finche\' vale', async () => {
    const { cfg } = await genAccount()
    const calls = mockFetch(() => Response.json({}))
    await sendFcmWake('fcm:' + TOKEN, cfg, NOW)
    await sendFcmWake('fcm:' + TOKEN, cfg, NOW + 1800)
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(1)
    await sendFcmWake('fcm:' + TOKEN, cfg, NOW + 3600)
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(2)
  })

  it('token disinstallato o di un altro progetto: dispositivo da cancellare', async () => {
    const { cfg } = await genAccount()
    mockFetch(() => Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }))
    expect((await sendFcmWake('fcm:' + TOKEN, cfg, NOW)).gone).toBe(true)
    mockFetch(() => Response.json({ error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } }, { status: 403 }))
    expect((await sendFcmWake('fcm:' + TOKEN, cfg, NOW)).gone).toBe(true)
    mockFetch(() => Response.json({ error: { message: 'The registration token is not a valid FCM registration token' } }, { status: 400 }))
    expect((await sendFcmWake('fcm:' + TOKEN, cfg, NOW)).gone).toBe(true)
  })

  it('errori nostri o temporanei NON cancellano il dispositivo', async () => {
    const { cfg } = await genAccount()
    for (const [status, body] of [[400, 'Invalid JSON payload'], [429, 'QUOTA_EXCEEDED'], [500, ''], [503, 'UNAVAILABLE'], [401, 'UNAUTHENTICATED']] as const) {
      mockFetch(() => new Response(body, { status }))
      const r = await sendFcmWake('fcm:' + TOKEN, cfg, NOW)
      expect(r, String(status)).toEqual({ ok: false, status, gone: false })
    }
  })
})

describe('pushToDevices con dispositivi misti', () => {
  const PK = 'a'.repeat(64)
  const VAPID = { publicKey: 'k', privateKey: 'k', subject: 'mailto:t@example.com' }
  function setup() {
    const h = sqliteD1()
    const dir = new URL('../../../../migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
    h.sqlite.prepare("INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at) VALUES(?,?,'p','a',?)").run(PK, 'https://push.example/1', NOW)
    h.sqlite.prepare("INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at) VALUES(?,?,'','',?)").run(PK, 'fcm:' + TOKEN, NOW)
    mocks.webpush.mockResolvedValue({ ok: true, status: 201, gone: false })
    return h
  }

  it('ogni riga va al suo mittente; il Web Push non vede mai un endpoint fcm:', async () => {
    const h = setup()
    const { cfg } = await genAccount()
    const calls = mockFetch(() => Response.json({}))
    const r = await pushToDevices(h.db, VAPID, await loadDevicesForPubkey(h.db, PK), ['e1'], NOW, { fcm: cfg })
    expect(r).toMatchObject({ sent: 2, failed: 0 })
    expect(mocks.webpush).toHaveBeenCalledTimes(1)
    expect(mocks.webpush.mock.calls[0][0]).toBe('https://push.example/1')
    expect(calls.some((c) => c.url.includes('messages:send'))).toBe(true)
    h.sqlite.close()
  })

  it('senza service account il dispositivo FCM si salta, non si cancella e non si conta fallito', async () => {
    const h = setup()
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy)
    const r = await pushToDevices(h.db, VAPID, await loadDevicesForPubkey(h.db, PK), ['e1'], NOW)
    expect(r).toMatchObject({ sent: 1, failed: 0, pruned: 0 })
    expect(fetchSpy).not.toHaveBeenCalled()
    const fcm = h.sqlite.prepare("SELECT seen_ids FROM push_subs WHERE endpoint LIKE 'fcm:%'").get() as { seen_ids: string | null }
    expect(fcm.seen_ids).toBeNull() // gli id restano "nuovi" per quando FCM tornera' configurato
    h.sqlite.close()
  })

  it('token morto: la riga FCM viene cancellata', async () => {
    const h = setup()
    const { cfg } = await genAccount()
    mockFetch(() => Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }))
    const r = await pushToDevices(h.db, VAPID, await loadDevicesForPubkey(h.db, PK), ['e1'], NOW, { fcm: cfg })
    expect(r.pruned).toBe(1)
    expect(h.sqlite.prepare("SELECT COUNT(*) n FROM push_subs WHERE endpoint LIKE 'fcm:%'").get()).toEqual({ n: 0 })
    h.sqlite.close()
  })
})
