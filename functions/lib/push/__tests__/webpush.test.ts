// Il JWT VAPID autorizza l'invio push: se la firma o i claim sono sbagliati, il
// push service rifiuta (401) e nessuna notifica parte. Genera una vera coppia
// P-256, firma, e VERIFICA firma + claim con Web Crypto.
import { describe, it, expect } from 'vitest'
import { signVapidJwt, type VapidConfig } from '../webpush'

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
