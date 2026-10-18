// Client del servizio di registrazione NIP-05 @flectos.com.
// Parla con le Pages Functions: GET /.well-known/nostr.json (disponibilità) e
// POST /api/nip05/reserve (prenotazione firmata NIP-98).
//
// La firma riusa i builder NIP-98 già presenti per gli upload NIP-96
// (createNip98AuthEvent / createNip98AuthEventNip07): kind:27235, tag u/method/
// payload, base64 standard via btoa, lato server verificati con verifyEvent.

import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  createNip98AuthEvent,
  createNip98AuthEventNip07,
} from './nip96'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'
import { erroreHttpApi } from '../api/errori'

// Charset/lunghezze allineati a functions/lib/names.ts (server = fonte di verità,
// qui solo per feedback immediato; i nomi riservati li rifiuta il server con 409).
const NAME_RE = /^[a-z0-9_-]+$/
export const NAME_MIN = 2
export const NAME_MAX = 30

// Mirror della lista riservati del server (functions/lib/names.ts RESERVED_NAMES):
// il server resta la FONTE DI VERITÀ (rifiuta con 409 name_reserved), qui solo
// per dare feedback immediato in pagina ("Riservato") invece di "Disponibile →
// errore". TENERE IN SYNC con la lista server quando cambia.
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  '_',
  'flectos', 'flecto', 'team', 'official', 'staff', 'owner',
  'admin', 'administrator', 'root', 'mod', 'moderator', 'support', 'help',
  'info', 'contact', 'abuse', 'security', 'privacy', 'legal', 'billing',
  'payments', 'donate', 'noreply', 'no-reply', 'postmaster', 'webmaster',
  'api', 'app', 'www', 'mail', 'status', 'relay', 'relays', 'well-known',
  'nostr', 'pay', 'invoice', 'register', 'login', 'auth',
])

/** True se il nome (già normalizzato) è riservato. Vedi nota su RESERVED_NAMES. */
export function isReservedName(name: string): boolean {
  return RESERVED_NAMES.has(name)
}

export type Tier = '1y' | '5y' | 'lifetime'

export interface TierInfo {
  id: Tier
  priceSat: number
}

// priceSat va tenuto allineato a functions/lib/lightning.ts TIER_PRICES_SAT
// (il server resta la fonte di verità: l'importo reale arriva nella risposta
// di reserve; qui è solo per mostrarlo prima della prenotazione).
// `label` e `hint` NON stanno qui, ed e' voluto. Erano frasi italiane dentro
// una costante di modulo, e `Nip05Page` le ha gia' sostituite con
// `nip05.tier.<id>.label` / `.hint` lette dal dizionario: lasciarle sarebbe
// stato italiano morto in attesa che qualcuno lo riusasse. Il testo di un tier
// si chiede a `t()`, non a questa tabella, che resta la sola fonte dei PREZZI.
export const TIERS: readonly TierInfo[] = [
  { id: '1y', priceSat: 2500 },
  { id: '5y', priceSat: 10000 },
  { id: 'lifetime', priceSat: 30000 },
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

/**
 * Risposta di /api/nip05/status, che è PUBBLICO e non autenticato.
 *
 * Volutamente più povera di [EntryStatus]: l'endpoint distingue solo `free`,
 * `active` e `taken`. Prima esponeva anche pending/grace/revoked con i
 * timestamp esatti, per qualsiasi nome, abbastanza per cronometrare uno snipe
 * nell'istante in cui la finestra di grazia di qualcun altro si chiude.
 * Lo stato di dettaglio dei PROPRI nomi arriva da /api/nip05/names, firmato.
 */
export interface StatusResult {
  name: string
  status: 'free' | 'active' | 'taken'
  expires_at?: number | null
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
  if (name.length === 0) return t('nip05.validate.nameRequired')
  if (name.length < NAME_MIN) return t('nip05.validate.tooShort', { min: NAME_MIN })
  if (name.length > NAME_MAX) return t('nip05.validate.tooLong', { max: NAME_MAX })
  if (!NAME_RE.test(name)) return t('nip05.validate.charset')
  return null
}

/**
 * Verifica se un nome risulta già ATTIVO (registrato) interrogando l'endpoint
 * pubblico NIP-05. Best-effort: una prenotazione `pending` altrui non compare
 * qui (solo le entry active), la verità definitiva la dà reserveName (409).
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

  if (!res.ok) throw await erroreHttpApi(res)

  return (await res.json()) as ReserveResult
}

// --- Gestione dei nomi posseduti (lista / rinnovo / revoca) -----------------

// sha256 del body VUOTO: per le richieste senza body (GET lista) il server
// (verifyNip98) richiede comunque il tag `payload`. Lo precalcoliamo una volta.
const EMPTY_PAYLOAD_HASH = bytesToHex(sha256(new TextEncoder().encode('')))

/** Una entry posseduta dal titolare loggato (vista da /api/nip05/names). */
export interface MyName {
  name: string
  status: EntryStatus
  tier: Tier | null
  created_at: number
  expires_at: number | null
  grace_until: number | null
  reserved_until: number | null
}

interface MyNamesResult {
  pubkey: string
  names: MyName[]
}

/**
 * Elenca i nomi del titolare loggato. Firma NIP-98 su GET (body vuoto): il
 * server ricava la pubkey dalla firma e ritorna SOLO i nomi di quella pubkey
 * (niente reverse-enumeration via query param).
 *
 * L'endpoint e' monouso come tutti gli altri (FL-24): ogni chiamata firma un
 * evento nuovo, e da FL-24 quel nuovo evento porta anche un tag `nonce` casuale
 * (vedi `nonceNip98` in nip96.ts), quindi due letture nello stesso secondo non
 * collidono sull'id.
 */
export async function listMyNames(loginMethod: LoginMethod): Promise<MyName[]> {
  const url = `${location.origin}/api/nip05/names`
  const authEvent = await buildAuthEvent(url, 'GET', EMPTY_PAYLOAD_HASH, loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    headers: { Accept: 'application/json', Authorization: `Nostr ${authHeader}` },
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return ((await res.json()) as MyNamesResult).names
}

// --- Audit dei reminder inviati (solo admin) --------------------------------

/** Una riga del log dei promemoria di scadenza usciti (vista operatore). */
export interface ReminderLogEntry {
  id: number
  name: string
  pubkey_hex: string
  stage: number // soglia: 30 | 7 | 1 (giorni)
  days_left: number
  expires_at: number
  relays_ok: number
  relays_tried: number
  sent_at: number
  outcome: 'sent' | 'failed'
  attempts: number
}

/** Un nome in scadenza il cui reminder dovuto non risulta ancora consegnato. */
export interface PendingReminder {
  name: string
  pubkey_hex: string
  expires_at: number
  days_left: number
  due_stage: number
  attempts: number // ritentativi falliti (0 = mai tentato / appena entrato in finestra)
  relays_tried: number
}

export interface ReminderStats {
  sent_total: number
  sent_30d: number
  failing: number
}

export interface ReminderLogPage {
  count: number
  next_before: number | null // cursore per la pagina successiva, o null se finita
  reminders: ReminderLogEntry[]
  pending?: PendingReminder[] // solo alla prima pagina (snapshot globale)
  stats?: ReminderStats // solo alla prima pagina
}

/**
 * Legge il log dei reminder inviati. Firma NIP-98 su GET (body vuoto); il server
 * ammette solo pubkey in ADMIN_PUBKEYS (403 altrimenti). Monouso: e' l'unico
 * endpoint firmato che espone dati di nomi ALTRUI, e il consumo dell'evento c'e'
 * dal fix che lo ha reso tale. `before` pagina "più vecchi di" (next_before),
 * `name` filtra un singolo nome.
 */
export async function listReminderLog(params: {
  loginMethod: LoginMethod
  name?: string
  limit?: number
  before?: number | null
}): Promise<ReminderLogPage> {
  const qs = new URLSearchParams()
  if (params.name) qs.set('name', normalizeName(params.name))
  if (params.limit) qs.set('limit', String(params.limit))
  if (params.before != null) qs.set('before', String(params.before))
  const query = qs.toString()
  const url = `${location.origin}/api/nip05/reminders-log${query ? `?${query}` : ''}`

  // Il tag `u` firmato include la query: il server confronta solo host+pathname
  // (ignora la query), quindi la firma resta valida al variare dei filtri.
  const authEvent = await buildAuthEvent(url, 'GET', EMPTY_PAYLOAD_HASH, params.loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    headers: { Accept: 'application/json', Authorization: `Nostr ${authHeader}` },
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return (await res.json()) as ReminderLogPage
}

export type RenewResult = {
  name: string
  status: 'active' | 'grace'
  tier: Tier
  would_expire_at: number | null
  settled?: false
  payment: ReservePayment
} | {
  name: string
  status: 'active'
  tier: Tier | null
  expires_at: number | null
  would_expire_at: number | null
  settled: true
}

/**
 * Rinnova un nome posseduto: firma NIP-98 sul body {name,tier}, POST a
 * /api/nip05/renew. Ritorna la stessa shape `payment` di reserve (bolt11/QR),
 * così la UI riusa il flusso invoice+polling. Il pagamento estende expires_at
 * fino a `would_expire_at` (lato server/settle). Se il pagamento precedente
 * risulta già pagato, lo accredita e ritorna `settled: true` senza nuovo conio.
 */
export async function renewName(params: {
  name: string
  tier: Tier
  loginMethod: LoginMethod
}): Promise<RenewResult> {
  const name = normalizeName(params.name)
  const url = `${location.origin}/api/nip05/renew`
  const body = JSON.stringify({ name, tier: params.tier })
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))

  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, params.loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${authHeader}` },
    body,
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return (await res.json()) as RenewResult
}

export interface RestoreResult {
  name: string
  status: 'active' | 'grace'
  expires_at: number | null
}

/**
 * Ripristina un nome revocato (annulla la revoca) entro la finestra di reclaim.
 * Firma NIP-98 sul body {name}, POST a /api/nip05/restore. Gratuito: riporta il
 * nome ad active (o grace se nel frattempo è scaduto), con la scadenza originale.
 */
export async function restoreName(params: {
  name: string
  loginMethod: LoginMethod
}): Promise<RestoreResult> {
  const name = normalizeName(params.name)
  const url = `${location.origin}/api/nip05/restore`
  const body = JSON.stringify({ name })
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))

  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, params.loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${authHeader}` },
    body,
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return (await res.json()) as RestoreResult
}

export interface RevokeResult {
  name: string
  status: 'revoked'
  already?: boolean
}

/**
 * Revoca un nome posseduto: firma NIP-98 sul body {name,reason?}, POST a
 * /api/nip05/revoke. Lo stato passa a 'revoked' (mai DELETE). Idempotente lato
 * server (revoca già fatta → already:true).
 */
export async function revokeName(params: {
  name: string
  reason?: string
  loginMethod: LoginMethod
}): Promise<RevokeResult> {
  const name = normalizeName(params.name)
  const url = `${location.origin}/api/nip05/revoke`
  const payload: { name: string; reason?: string } = { name }
  if (params.reason) payload.reason = params.reason
  const body = JSON.stringify(payload)
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))

  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, params.loginMethod)
  const authHeader = btoa(JSON.stringify(authEvent))

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${authHeader}` },
    body,
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return (await res.json()) as RevokeResult
}
