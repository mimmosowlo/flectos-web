// Validazione della PushSubscription Web Push inviata dal client (Fase 3). PURA.
// Forma attesa (dal browser): { subscription: { endpoint, keys: { p256dh, auth } } }.
// Spec: design interno Fase 3 (push gateway) §3.1.

import { checkUrlSsrf } from '../blossom/ssrf'

export interface PushSubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
}

const MAX_ENDPOINT_LENGTH = 2048
const MAX_P256DH_LENGTH = 256
const MAX_AUTH_LENGTH = 128
const UNSAFE_CHARS_RE = /[\s\x00-\x1f\x7f]/

export function parsePushSubscription(body: unknown): PushSubscriptionInput | null {
  if (!body || typeof body !== 'object') return null
  const sub = (body as Record<string, unknown>).subscription
  if (!sub || typeof sub !== 'object') return null
  const s = sub as Record<string, unknown>

  const endpoint = s.endpoint
  // Gli endpoint push dei browser sono sempre https.
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > MAX_ENDPOINT_LENGTH ||
    UNSAFE_CHARS_RE.test(endpoint) ||
    !/^https:\/\//i.test(endpoint)
  ) return null
  // L'endpoint e' un URL scelto da chi chiama, e il gateway ci fara' POST sopra
  // a ogni notifica: senza guardia e' una primitiva di richiesta in uscita
  // cieca, puntabile su loopback, reti private o metadata di rete. Lo schema
  // https da solo non basta, https://127.0.0.1 lo soddisfa.
  //
  // La guardia c'era gia' (scritta per /blossom/mirror) e semplicemente non era
  // cablata qui. Il JWT VAPID e' legato all'`aud`, quindi non sarebbe comunque
  // riusabile altrove, ma la richiesta parte lo stesso.
  if (!checkUrlSsrf(endpoint).ok) return null

  const keys = s.keys
  if (!keys || typeof keys !== 'object') return null
  const k = keys as Record<string, unknown>
  if (
    typeof k.p256dh !== 'string' ||
    !k.p256dh ||
    k.p256dh.length > MAX_P256DH_LENGTH ||
    UNSAFE_CHARS_RE.test(k.p256dh)
  ) return null
  if (
    typeof k.auth !== 'string' ||
    !k.auth ||
    k.auth.length > MAX_AUTH_LENGTH ||
    UNSAFE_CHARS_RE.test(k.auth)
  ) return null

  return { endpoint, p256dh: k.p256dh, auth: k.auth }
}
