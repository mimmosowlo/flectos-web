// Invio Web Push dal gateway (Fase 3), implementato con Web Crypto (Workers).
//
// SEMPLIFICAZIONE CHIAVE: il nostro push è VUOTO ("sveglia, controlla la inbox").
// Un messaggio Web Push SENZA payload non richiede la cifratura RFC 8291
// (ECDH/HKDF/AES): basta il VAPID JWT (RFC 8292, ES256) come autorizzazione. La
// subscription (p256dh/auth) la memorizziamo comunque, per eventuali payload futuri.
// Spec: design interno Fase 3 (push gateway) §3.4.

import { checkUrlSsrf } from '../blossom/ssrf'

export interface VapidConfig {
  publicKey: string // base64url del punto EC non compresso (0x04||X||Y), 65 byte
  privateKey: string // base64url dello scalare privato d, 32 byte
  subject: string // "mailto:..." o URL del sito (RFC 8292)
}

// --- base64url <-> bytes -----------------------------------------------------
function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
function bytesToB64url(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function strToB64url(s: string): string {
  return bytesToB64url(new TextEncoder().encode(s))
}

// Importa la chiave privata VAPID come CryptoKey ECDSA P-256, ricostruendo la JWK
// (x,y dal punto pubblico non compresso, d dallo scalare privato).
async function importVapidPrivate(publicKey: string, privateKey: string): Promise<CryptoKey> {
  const pub = b64urlToBytes(publicKey) // 0x04 || X(32) || Y(32)
  if (pub.length !== 65 || pub[0] !== 0x04) throw new Error('VAPID public key non valida')
  const x = bytesToB64url(pub.slice(1, 33))
  const y = bytesToB64url(pub.slice(33, 65))
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', x, y, d: privateKey, ext: true }
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
}

/**
 * Firma un JWT VAPID (ES256) per l'endpoint push. `aud` = origin dell'endpoint,
 * `exp` <= 24h (usiamo 12h), `sub` = contatto. Testabile: firma verificabile.
 */
export async function signVapidJwt(endpoint: string, vapid: VapidConfig, now: number): Promise<string> {
  const aud = new URL(endpoint).origin
  const header = strToB64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  const payload = strToB64url(JSON.stringify({ aud, exp: now + 12 * 60 * 60, sub: vapid.subject }))
  const signingInput = `${header}.${payload}`

  const key = await importVapidPrivate(vapid.publicKey, vapid.privateKey)
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(signingInput))
  // Web Crypto ECDSA restituisce già r||s (64 byte), il formato di JWS ES256.
  return `${signingInput}.${bytesToB64url(sig)}`
}

export interface WebPushResult {
  ok: boolean
  status: number
  gone: boolean // 404/410: subscription morta -> il chiamante la elimina
}

/**
 * Invia un push VUOTO (nessun payload) alla subscription. Solo header VAPID + TTL.
 * `gone` true su 404/410 (subscription non più valida).
 */
export async function sendEmptyWebPush(
  endpoint: string,
  vapid: VapidConfig,
  now: number,
  ttlSec = 24 * 60 * 60,
  topic = 'flectos-wake',
  timeoutMs = 10_000,
): Promise<WebPushResult> {
  // Ricontrollato qui, non solo in registrazione: in push_subs ci sono righe
  // scritte PRIMA che il controllo esistesse, e questa e' l'unica funzione che
  // trasforma quella stringa in una richiesta vera.
  if (!checkUrlSsrf(endpoint).ok) {
    // `gone` cosi' il chiamante la elimina: un endpoint che punta all'interno
    // non diventera' mai valido, e riprovarci a ogni tick e' solo rumore.
    return { ok: false, status: 0, gone: true }
  }

  const jwt = await signVapidJwt(endpoint, vapid, now)
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
      TTL: String(ttlSec),
      // RFC 8030 §5.3: senza questo header l'urgency vale `normal`, e con urgency
      // normal FCM NON sveglia un device Android in Doze: accoda il push e lo
      // consegna solo quando il device esce da Doze o l'utente apre la PWA. Col TTL
      // di 24h il messaggio non viene scartato, quindi il sintomo è "la notifica
      // arriva solo quando apro l'app", verificato dal vivo su Chrome Android.
      // `high` è la classe delle notifiche time-sensitive, che è ciò che è un DM.
      Urgency: 'high',
      // RFC 8030 §5.4: i push non ancora consegnati con lo stesso Topic si
      // sostituiscono a vicenda, per subscription. Il nostro push è vuoto e
      // sempre identico ("sveglia, controlla l'inbox"), e il Service Worker li
      // collassa già in una sola notifica (tag 'flectos-push' in sw.ts): senza
      // Topic, un device offline accumulerebbe N push per N gift wrap e ne
      // riceverebbe N al risveglio, tutti per mostrare la stessa notifica.
      // Da RIMUOVERE se un giorno il push porterà un payload: a quel punto i
      // singoli push tornerebbero distinguibili e il collapse perderebbe dati.
      // Le chiamate usano un Topic diverso ('flectos-call'): con lo stesso, un
      // push di chiamata e uno di messaggio non consegnati si sostituirebbero a
      // vicenda, e lo squillo verrebbe mangiato dal messaggio arrivato dopo.
      Topic: topic,
      'Content-Length': '0',
    },
  })
  // The response payload is unused. Release its connection before scheduling
  // more devices, including when a push service returns an error body.
  await res.body?.cancel().catch(() => {})
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 }
}
