// Il JWT VAPID autorizza l'invio push: se la firma o i claim sono sbagliati, il
// push service rifiuta (401) e nessuna notifica parte. Genera una vera coppia
// P-256, firma, e VERIFICA firma + claim con Web Crypto.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { signVapidJwt, sendEmptyWebPush, type VapidConfig } from '../webpush'

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
function bytesToB64url(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function jsonFromB64url(s: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)))
}

async function genVapid(): Promise<{ vapid: VapidConfig; pub: Uint8Array }> {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const rawPub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer)
  const jwk = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey
  return {
    vapid: { publicKey: bytesToB64url(rawPub), privateKey: jwk.d as string, subject: 'mailto:test@flectos.com' },
    pub: rawPub,
  }
}

const NOW = 1_700_000_000
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'

describe('signVapidJwt', () => {
  it('produce un JWT ES256 con firma valida e claim corretti', async () => {
    const { vapid, pub } = await genVapid()
    const jwt = await signVapidJwt(ENDPOINT, vapid, NOW)

    const [h, p, sig] = jwt.split('.')
    expect(h && p && sig).toBeTruthy()

    // header
    expect(jsonFromB64url(h)).toEqual({ typ: 'JWT', alg: 'ES256' })
    // claims
    const claims = jsonFromB64url(p)
    expect(claims.aud).toBe('https://fcm.googleapis.com') // origin dell'endpoint
    expect(claims.sub).toBe('mailto:test@flectos.com')
    expect(claims.exp).toBe(NOW + 12 * 60 * 60)

    // firma verificabile con la chiave pubblica
    const verifyKey = await crypto.subtle.importKey('raw', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      b64urlToBytes(sig),
      new TextEncoder().encode(`${h}.${p}`),
    )
    expect(valid).toBe(true)
  })

  it('aud segue l\'origin dell\'endpoint', async () => {
    const { vapid } = await genVapid()
    const jwt = await signVapidJwt('https://updates.push.services.mozilla.com/wpush/v2/xyz', vapid, NOW)
    expect(jsonFromB64url(jwt.split('.')[1]).aud).toBe('https://updates.push.services.mozilla.com')
  })

  it('una firma con chiave diversa NON verifica (anti-manomissione)', async () => {
    const a = await genVapid()
    const b = await genVapid()
    const jwt = await signVapidJwt(ENDPOINT, a.vapid, NOW)
    const [h, p, sig] = jwt.split('.')
    const wrongKey = await crypto.subtle.importKey('raw', b.pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, wrongKey, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`))
    expect(valid).toBe(false)
  })
})

// Gli header dell'invio non erano coperti da test, ed è così che `Urgency` è
// rimasto fuori: il push partiva, FCM rispondeva 201, ma su Android in Doze la
// notifica restava in coda fino all'apertura della PWA. Difetto invisibile sia
// nei test sia nei log lato server, solo il device lo mostrava.
describe('sendEmptyWebPush', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('times out a stalled push service instead of blocking the device pool', async () => {
    const { vapid } = await genVapid()
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
    }))
    await expect(sendEmptyWebPush(ENDPOINT, vapid, NOW, undefined, undefined, 10))
      .rejects.toMatchObject({ name: 'TimeoutError' })
  })

  it('releases an unused error response body', async () => {
    const { vapid } = await genVapid(), cancelled = vi.fn()
    const body = new ReadableStream({ cancel: cancelled })
    vi.stubGlobal('fetch', async () => new Response(body, { status: 503 }))
    expect((await sendEmptyWebPush(ENDPOINT, vapid, NOW)).ok).toBe(false)
    expect(cancelled).toHaveBeenCalledOnce()
  })

  async function captureRequest(status = 201): Promise<{ url: string; init: RequestInit }> {
    const { vapid } = await genVapid()
    let captured: { url: string; init: RequestInit } | null = null
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      captured = { url, init }
      return new Response(null, { status })
    })
    await sendEmptyWebPush(ENDPOINT, vapid, NOW)
    if (!captured) throw new Error('fetch non chiamata')
    return captured
  }

  it('manda Urgency: high, senza, FCM non sveglia Android in Doze', async () => {
    const { init } = await captureRequest()
    expect((init.headers as Record<string, string>).Urgency).toBe('high')
    expect(init.redirect).toBe('error')
  })

  it('manda un Topic valido per RFC 8030 (<=32 char, alfabeto base64url)', async () => {
    const { init } = await captureRequest()
    const topic = (init.headers as Record<string, string>).Topic
    expect(topic).toBe('flectos-wake')
    expect(topic.length).toBeLessThanOrEqual(32)
    expect(topic).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('manda TTL e VAPID, e nessun payload', async () => {
    const { url, init } = await captureRequest()
    const headers = init.headers as Record<string, string>
    expect(url).toBe(ENDPOINT)
    expect(init.method).toBe('POST')
    expect(headers.TTL).toBe(String(24 * 60 * 60))
    expect(headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/)
    expect(init.body).toBeUndefined()
  })

  it('404 e 410 marcano la subscription come gone (il chiamante la elimina)', async () => {
    const { vapid } = await genVapid()
    for (const status of [404, 410]) {
      vi.stubGlobal('fetch', async () => new Response(null, { status }))
      const r = await sendEmptyWebPush(ENDPOINT, vapid, NOW)
      expect(r.gone).toBe(true)
      expect(r.ok).toBe(false)
    }
  })

  it('un 429 NON è gone: la subscription va conservata e ritentata', async () => {
    const { vapid } = await genVapid()
    vi.stubGlobal('fetch', async () => new Response(null, { status: 429 }))
    const r = await sendEmptyWebPush(ENDPOINT, vapid, NOW)
    expect(r.gone).toBe(false)
    expect(r.ok).toBe(false)
  })
})
