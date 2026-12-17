// Sveglia via Firebase Cloud Messaging per l'app Android (versione Play).
//
// Come il Web Push, il messaggio e' una SVEGLIA senza contenuto: niente testo,
// niente mittente, niente id di evento. Google vede solo che "qualcosa e'
// arrivato per questo dispositivo" e se e' una chiamata (serve per squillare
// subito). L'app, svegliata, scarica i messaggi dai relay e li decifra in locale.
//
// Le righe FCM stanno in `push_subs` come tutte le altre, con l'endpoint nella
// forma `fcm:<token>`. Un endpoint Web Push e' sempre https://, quindi i due tipi
// non si confondono e non serve una colonna in piu'.
//
// Autorizzazione: API HTTP v1, con un access token OAuth ottenuto firmando un
// JWT RS256 con la chiave del service account (segreto FCM_SERVICE_ACCOUNT).

import type { WebPushResult } from './webpush'

export const FCM_PREFIX = 'fcm:'

export interface FcmConfig {
  projectId: string
  clientEmail: string
  privateKeyPem: string
}

/** Il JSON del service account scaricato da Firebase, o null se manca/non valido. */
export function parseFcmConfig(raw: string | undefined | null): FcmConfig | null {
  if (!raw) return null
  try {
    const j = JSON.parse(raw) as Record<string, unknown>
    const projectId = j.project_id, clientEmail = j.client_email, privateKeyPem = j.private_key
    if (typeof projectId !== 'string' || !/^[a-z0-9-]{4,64}$/.test(projectId)) return null
    if (typeof clientEmail !== 'string' || !clientEmail.includes('@')) return null
    if (typeof privateKeyPem !== 'string' || !privateKeyPem.includes('PRIVATE KEY')) return null
    return { projectId, clientEmail, privateKeyPem }
  } catch {
    return null
  }
}

export function isFcmEndpoint(endpoint: string): boolean {
  return endpoint.startsWith(FCM_PREFIX)
}

/** Token di registrazione FCM: caratteri base64url piu' ':' e lunghezza plausibile. */
export function parseFcmToken(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9_:-]{32,4096}$/.test(v) ? v : null
}

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const enc = (s: string) => new TextEncoder().encode(s)

function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '')
  const bin = atob(body)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

/** JWT RS256 per lo scambio con l'access token Google (RFC 7523). */
export async function signGoogleJwt(cfg: FcmConfig, now: number): Promise<string> {
  const header = b64url(enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
  const claims = b64url(enc(JSON.stringify({ iss: cfg.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })))
  const input = `${header}.${claims}`
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(cfg.privateKeyPem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc(input))
  return `${input}.${b64url(new Uint8Array(sig))}`
}

// Un access token vale un'ora: lo si tiene per isolate invece di chiederne uno
// a ogni push. La chiave della cache e' l'account, cosi' una rotazione del
// segreto non riusa il token vecchio.
let cache: { account: string; token: string; expires: number } | null = null

export function _resetFcmTokenCache(): void { cache = null }

export async function getFcmAccessToken(cfg: FcmConfig, now: number, timeoutMs = 10_000): Promise<string> {
  const account = `${cfg.projectId}/${cfg.clientEmail}`
  if (cache && cache.account === account && cache.expires - 60 > now) return cache.token
  const assertion = await signGoogleJwt(cfg, now)
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion}`,
  })
  const j = await res.json().catch(() => null) as { access_token?: unknown; expires_in?: unknown } | null
  if (!res.ok || typeof j?.access_token !== 'string') throw new Error(`FCM oauth ${res.status}`)
  const ttl = typeof j.expires_in === 'number' ? j.expires_in : 3600
  cache = { account, token: j.access_token, expires: now + ttl }
  return j.access_token
}

/**
 * Il token e' morto per sempre? 404 UNREGISTERED e 403 SENDER_ID_MISMATCH si'.
 * Un 400 solo se Google dice che e' il TOKEN a non essere valido: un 400 dovuto
 * al messaggio sarebbe un nostro bug, e cancellare i dispositivi lo nasconderebbe.
 */
function isGone(status: number, body: string): boolean {
  if (status === 404) return true
  if (status === 403) return /SENDER_ID_MISMATCH/.test(body)
  if (status === 400) return /registration token/i.test(body)
  return false
}

/** Manda la sveglia FCM. Stesso contratto di `sendEmptyWebPush`. */
export async function sendFcmWake(
  endpoint: string,
  cfg: FcmConfig,
  now: number,
  ttlSec = 24 * 60 * 60,
  topic = 'flectos-wake',
  timeoutMs = 10_000,
): Promise<WebPushResult> {
  const token = parseFcmToken(endpoint.slice(FCM_PREFIX.length))
  if (!isFcmEndpoint(endpoint) || !token) return { ok: false, status: 0, gone: true }
  const access = await getFcmAccessToken(cfg, now, timeoutMs)
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${cfg.projectId}/messages:send`, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        // Solo "data": niente blocco "notification", che Google mostrerebbe da
        // solo col SUO testo. `t` dice all'app se far squillare (c), test (test) o messaggio (m).
        data: { t: topic === 'flectos-call' ? 'c' : topic === 'flectos-test' ? 'test' : 'm' },
        android: {
          // HIGH sveglia il telefono anche in Doze, come Urgency: high nel Web Push.
          priority: 'HIGH',
          ttl: `${ttlSec}s`,
          // Come il Topic del Web Push: le sveglie non consegnate si sostituiscono.
          collapse_key: topic,
        },
      },
    }),
  })
  const body = res.ok ? '' : await res.text().catch(() => '')
  if (res.ok) await res.body?.cancel().catch(() => {})
  // Access token rifiutato: si butta la cache, il giro dopo ne chiede uno nuovo.
  if (res.status === 401) cache = null
  return { ok: res.ok, status: res.status, gone: isGone(res.status, body) }
}
