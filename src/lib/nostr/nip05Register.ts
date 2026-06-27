// Client del servizio di registrazione NIP-05 @flectos.com.
// Parla con le Pages Functions: GET /.well-known/nostr.json (disponibilità) e
// POST /api/nip05/reserve (prenotazione firmata NIP-98).
//
// La firma riusa i builder NIP-98 già presenti per gli upload NIP-96
// (createNip98AuthEvent / createNip98AuthEventNip07) — kind:27235, tag u/method/
// payload, base64 standard via btoa, lato server verificati con verifyEvent.

import { bytesToHex } from '@noble/hashes/utils'
import { sha256 } from '@noble/hashes/sha256'
import {
  createNip98AuthEvent,
  createNip98AuthEventNip07,
} from './nip96'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'

// Charset/lunghezze allineati a functions/lib/names.ts (server = fonte di verità,
// qui solo per feedback immediato; i nomi riservati li rifiuta il server con 409).
const NAME_RE = /^[a-z0-9_-]+$/
export const NAME_MIN = 2
export const NAME_MAX = 30

export type Tier = '1y' | '5y' | 'lifetime'

export interface TierInfo {
  id: Tier
  label: string
  hint: string
  priceSat: number
}

// priceSat va tenuto allineato a functions/lib/lightning.ts TIER_PRICES_SAT
// (il server resta la fonte di verità: l'importo reale arriva nella risposta
// di reserve; qui è solo per mostrarlo prima della prenotazione).
export const TIERS: readonly TierInfo[] = [
  { id: '1y', label: '1 anno', hint: 'Rinnovabile', priceSat: 2500 },
  { id: '5y', label: '5 anni', hint: 'Meno rinnovi', priceSat: 10000 },
  { id: 'lifetime', label: 'A vita', hint: 'Per sempre', priceSat: 30000 },
]

export interface ReservePayment {
  provider: string
  // phoenixd: invoice reale da pagare
  bolt11?: string
  amount_sat?: number
  payment_hash?: string
  // stub (Lightning non ancora configurato)
  invoice_id?: string
  note?: string
}

export type EntryStatus = 'free' | 'pending' | 'active' | 'grace' | 'revoked'

export interface StatusResult {
  name: string
  status: EntryStatus
  expires_at?: number | null
  reserved_until?: number | null
}

/** Stato corrente di un nome (per il polling post-invoice). */
export async function getNameStatus(name: string): Promise<StatusResult> {
  const url = `${location.origin}/api/nip05/status?name=${encodeURIComponent(normalizeName(name))}`
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`status ${res.status}`)
  return (await res.json()) as StatusResult
}

export interface ReserveResult {
  name: string
  status: 'pending'
  tier: Tier
  reserved_until: number
  payment: ReservePayment
}

/** Normalizza una local-part: trim + lowercase (come il server). */
export function normalizeName(raw: string): string {
  return raw.trim().toLowerCase()
}

/**
 * Validazione lato client (feedback immediato). Ritorna un messaggio d'errore
 * oppure null se il formato è valido. Non controlla i nomi riservati: quello è
 * compito del server (risponde 409 name_reserved).
 */
export function validateNameClient(name: string): string | null {
  if (name.length === 0) return 'Inserisci un nome.'
  if (name.length < NAME_MIN) return `Almeno ${NAME_MIN} caratteri.`
  if (name.length > NAME_MAX) return `Massimo ${NAME_MAX} caratteri.`
  if (!NAME_RE.test(name)) return 'Solo lettere minuscole, cifre, - e _.'
  return null
}

/**
 * Verifica se un nome risulta già ATTIVO (registrato) interrogando l'endpoint
 * pubblico NIP-05. Best-effort: una prenotazione `pending` altrui non compare
 * qui (solo le entry active) — la verità definitiva la dà reserveName (409).
 * Ritorna la pubkey hex se attivo, null se libero.
 */
export async function lookupActiveName(name: string): Promise<string | null> {
  const url = `${location.origin}/.well-known/nostr.json?name=${encodeURIComponent(name)}`
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) return null
  const data = await res.json().catch(() => null)
  const pk = data?.names?.[name]
  return typeof pk === 'string' ? pk : null
}

// Costruisce l'evento NIP-98 firmato instradando per metodo di login.
async function buildAuthEvent(
  url: string,
  method: string,
  payloadHash: string,
  loginMethod: LoginMethod,
): Promise<object> {
  if (loginMethod === 'nip46') {
    return createNip98AuthEventNip07(url, method, await getFreshNip46Signer(), payloadHash)
  }
  if (loginMethod === 'nip07') {
    return createNip98AuthEventNip07(url, method, getSigner('nip07'), payloadHash)
  }
  // chiave locale (generated / nsec / passkey-restored): firma nel Worker
  return createNip98AuthEvent(url, method, payloadHash)
}

interface ApiError {
  error?: string
  message?: string
}

/**
 * Prenota un nome: firma un challenge NIP-98 legato al body, lo POSTa a
 * /api/nip05/reserve e ritorna la prenotazione `pending` (con invoice stub).
 * Su errore lancia con il messaggio del server.
 */
export async function reserveName(params: {
  name: string
  pubkey: string
  tier: Tier
  loginMethod: LoginMethod
}): Promise<ReserveResult> {
  const name = normalizeName(params.name)
  const url = `${location.origin}/api/nip05/reserve`

  // Il body firmato DEVE essere identico al body inviato: lo serializziamo una
  // volta sola e ne calcoliamo l'hash per il tag `payload` (anti-sostituzione).
  const body = JSON.stringify({ name, pubkey_hex: params.pubkey, tier: params.tier })
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))

  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, params.loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Nostr ${authHeader}`,
    },
    body,
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiError | null
    throw new Error(err?.message || `Errore ${res.status}`)
  }

  return (await res.json()) as ReserveResult
}
