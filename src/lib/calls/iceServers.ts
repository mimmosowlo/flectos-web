// Configurazione ICE (STUN/TURN) per le chiamate NIP-AC.
//
// Tre sorgenti, in ordine di precedenza:
//   1. TURN dell'utente, da Impostazioni (self-host o servizio terzo)
//   2. TURN di Flectos, credenziali effimere da /api/turn/credentials (NIP-98)
//   3. solo STUN, funziona, ma ~20% delle coppie di peer non si aggancia e la
//      modalità "sempre relay" non è disponibile
//
// Perché il TURN non è un optional di comodo: un ICE candidate contiene indirizzo
// IP e porta, e NIP-AC non prevede alcuna offuscazione (niente mDNS, niente
// filtraggio degli host candidate). Senza un TURN utilizzabile non esiste modo di
// nascondere il proprio IP al peer, vedi callSession.ts, che è il posto in cui
// `iceTransportPolicy: 'relay'` viene effettivamente applicato.
//
// Il TURN vede metadati (chi parla con chi, quanto a lungo, quanti byte) ma mai il
// contenuto: il media è cifrato DTLS-SRTP end-to-end e il relay inoltra ciphertext.

import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createNip98AuthEvent, createNip98AuthEventNip07 } from '../nostr/nip96'
import { getSigner, getFreshNip46Signer } from '../nostr/remoteSigner'
import { useTurnOverrideStore } from '../../store/turnOverrideStore'
import type { LoginMethod } from '../../store/authStore'

export const TURN_CREDENTIALS_PATH = '/api/turn/credentials'

// STUN di Cloudflare: è l'infrastruttura che serve anche il TURN, e l'app le
// parla già (Pages, Worker inbox), nessun osservatore nuovo. Ogni server STUN
// impara il tuo IP, quindi la lista si tiene corta di proposito.
// Verificato il 2026-09-02: Binding Request → Binding Success (0x0101) sulla 3478.
export const FALLBACK_STUN = 'stun:stun.cloudflare.com:3478'
/**
 * Porta 53: passa dove la 3478 è filtrata, ed è l'ULTIMA da provare.
 *
 * Non è il gradino innocuo che sembrava. Le reti che intercettano il DNS —
 * router domestici, hotel, quasi tutti gli operatori mobili — dirottano ogni
 * pacchetto UDP verso la 53 al proprio resolver, guardando solo il numero di
 * porta. Il browser interroga TUTTI i server STUN dallo stesso socket, quindi
 * la risposta fasulla del resolver rompe quel socket e fa sparire anche le
 * risposte degli altri server: da candidate srflx in 65 ms si passa a nessun
 * candidate srflx, e la chiamata non si aggancia più.
 *
 * Misurato il 2026-09-14 su rete reale, riproducibile: `3478+53` non produce
 * mai un srflx, `3478` da solo sempre, e la `53` accanto a un altro server sano
 * (stun.framasoft.org, usato solo per la prova) uccide anche quello. Un server
 * semplicemente morto (buco nero su 192.0.2.1) NON fa danno:
 * il guaio è specifico di chi risponde al posto tuo sullo stesso socket.
 *
 * Quindi va usata da sola, su un gathering tutto suo. Mai in lista con altri.
 */
export const FILTERED_NET_STUN = 'stun:stun.cloudflare.com:53'

/**
 * I gradini, in ordine. Uno alla volta, MAI insieme: vedi FILTERED_NET_STUN.
 *
 * Si sale solo quando il gradino corrente non ha prodotto un indirizzo
 * pubblico. Sono entrambi Cloudflare di proposito: la lista corta è una scelta
 * di privacy, e così nessun altro operatore impara l'IP di nessuno. Un terzo
 * gradino su un altro host sarebbe una riga in più qui, il resto del codice non
 * cambia.
 */
export const STUN_LADDER: readonly string[] = [FALLBACK_STUN, FILTERED_NET_STUN]

const DEFAULT_STUN: RTCIceServer[] = [{ urls: [STUN_LADDER[0]] }]

// Margine di sicurezza sulle credenziali effimere: si rinnovano due minuti prima
// della scadenza reale (o a metà per TTL molto corti), così sia le chiamate nuove
// sia il rinnovo proattivo a chiamata in corso hanno margine per rinegoziare.
const RENEW_MARGIN_MS = 120_000
// Quando il TURN non è disponibile si riprova presto: l'utente può aver appena
// attivato l'entitlement o essere rientrato online.
const STUN_ONLY_RETRY_MS = 5 * 60_000
const OVERRIDE_TTL_MS = 60 * 60_000

/** Perché il TURN non è disponibile. Serve alla UI per proporre l'acquisto
 *  invece di mostrare un guasto. */
export type IceReason = 'not_entitled' | 'not_configured' | 'upstream_error' | 'offline'

export interface IceConfig {
  iceServers: RTCIceServer[]
  /** Almeno un server TURN utilizzabile → "sempre relay" è possibile. */
  hasRelay: boolean
  source: 'override' | 'flectos' | 'stun-only'
  /** Presente solo quando hasRelay è false. */
  reason?: IceReason
  /** Epoch ms oltre il quale questa configurazione va rifatta. */
  expiresAt: number
}

let cache: IceConfig | null = null

// Chi mostra "il tuo indirizzo è protetto" deve leggere UNA sola verità. Senza
// questa notifica la riga di postura e la tab Chiamate tengono due copie
// indipendenti della stessa risposta, e dopo un acquisto del piano, che azzera
// la cache, la tab si aggiorna mentre il riepilogo in cima continua a dire
// "indirizzo visibile" finché non si riapre il pannello.
let cacheVersion = 0
const cacheListeners = new Set<() => void>()

function bumpIceCache(): void {
  cacheVersion++
  for (const l of cacheListeners) l()
}

export function iceCacheVersion(): number {
  return cacheVersion
}

export function subscribeIceCache(listener: () => void): () => void {
  cacheListeners.add(listener)
  return () => cacheListeners.delete(listener)
}

/**
 * La stessa configurazione senza i server TURN.
 *
 * Serve a chi RISPONDE: se non ha bisogno di nascondere il proprio indirizzo
 * (niente "sempre relay"), non deve allocare un relay. Un candidate relay che
 * non serve costa un'allocazione sul TURN, e soprattutto rende impossibile
 * prevedere di chi sia il relay che finirà nel percorso, quando entrambi i peer
 * ne offrono uno, sceglie ICE. Lasciando il relay al solo chiamante, il consumo
 * è attribuibile a chi ha iniziato la chiamata.
 *
 * Non è una rinuncia alla connettività: se poi ICE fallisce, callSession
 * rimette il TURN in configurazione e fa un restart (vedi addRelayAndRestart).
 */
export function withoutRelay(config: IceConfig): IceConfig {
  // Si tiene SOLO `urls`: senza URL turn le credenziali non servono più, e non
  // vanno lasciate in giro dentro una configurazione che non le userà.
  const iceServers: RTCIceServer[] = config.iceServers
    .map((s) => ({ urls: urlsOf(s).filter((u) => !isRelayUrl(u)) }))
    .filter((s) => s.urls.length > 0)
  return { ...config, iceServers, hasRelay: false }
}

/**
 * La stessa configurazione con UN SOLO server STUN, quello del gradino chiesto.
 *
 * Tiene l'invariante che rende sicuro l'uso della porta 53: in una
 * configurazione ICE non c'è mai più di uno STUN, quindi un server che risponde
 * male non può portarsi dietro gli altri. I server TURN non si toccano — hanno
 * le loro credenziali e fanno anche da STUN per conto loro.
 *
 * Oltre l'ultimo gradino restituisce la configurazione senza STUN: non è un
 * errore, è la constatazione che non ne resta nessuno da provare.
 */
export function withStunRung(config: IceConfig, rung: number): IceConfig {
  const scelto = STUN_LADDER[rung]
  const iceServers: RTCIceServer[] = config.iceServers
    .map((s) => ({ ...s, urls: urlsOf(s).filter(isRelayUrl) }))
    .filter((s) => s.urls.length > 0)
  if (scelto) iceServers.unshift({ urls: [scelto] })
  return { ...config, iceServers }
}

/** Da chiamare al logout, al cambio identità e quando cambia il TURN in Impostazioni. */
export function clearIceCache(): void {
  cache = null
  bumpIceCache()
}

/**
 * La configurazione già risolta, senza toccare la rete. `null` se non è mai
 * stata richiesta o è scaduta.
 *
 * Serve a chi deve solo SAPERE se un relay esiste (la riga di postura nelle
 * Impostazioni) senza per questo firmare un NIP-98 e interrogare l'endpoint.
 */
export function cachedIceConfig(): IceConfig | null {
  return cache && Date.now() < cache.expiresAt ? cache : null
}

function isRelayUrl(u: string): boolean {
  return /^turns?:/i.test(u)
}

function urlsOf(server: RTCIceServer): string[] {
  return Array.isArray(server.urls) ? server.urls : [server.urls]
}

function hasRelayServer(servers: RTCIceServer[]): boolean {
  return servers.some((s) => urlsOf(s).some(isRelayUrl))
}

/**
 * Scarta tutto ciò che non è stun:/turn:/turns:. La risposta arriva dal nostro
 * endpoint, ma è comunque input di rete: un URL con uno scheme diverso finirebbe
 * dritto in `new RTCPeerConnection()`, e un endpoint compromesso o mal configurato
 * non deve poter dettare a cosa si connette il browser.
 */
function sanitizeServers(raw: unknown): RTCIceServer[] {
  if (!Array.isArray(raw)) return []
  const out: RTCIceServer[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const o = item as { urls?: unknown; username?: unknown; credential?: unknown }
    const urls = (Array.isArray(o.urls) ? o.urls : [o.urls])
      .filter((u): u is string => typeof u === 'string')
      .filter((u) => /^(stuns?|turns?):/i.test(u))
    if (urls.length === 0) continue
    const server: RTCIceServer = { urls }
    if (typeof o.username === 'string') server.username = o.username
    if (typeof o.credential === 'string') server.credential = o.credential
    out.push(server)
  }
  return out
}

import { backendFetch, getBackendOrigin } from '../desktop/bridge'

// POST e non GET, come /api/entitlement/status: verifyNip98 lega la firma
// all'hash del body, quindi un body c'è comunque e conviene firmarlo.
async function buildAuthEvent(url: string, hash: string, loginMethod: LoginMethod): Promise<object> {
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, 'POST', await getFreshNip46Signer(), hash)
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, 'POST', getSigner('nip07'), hash)
  return createNip98AuthEvent(url, 'POST', hash)
}

function payloadHash(body: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(body)))
}

async function fetchFlectosTurn(loginMethod: LoginMethod): Promise<IceConfig | null> {
  const url = `${getBackendOrigin()}${TURN_CREDENTIALS_PATH}`
  const body = '{}'
  try {
    const authEvent = await buildAuthEvent(url, payloadHash(body), loginMethod)
    const res = await backendFetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}`,
      },
      body,
    })
    if (!res.ok) return null
    const data = (await res.json()) as { iceServers?: unknown; ttl?: unknown; reason?: unknown }
    const servers = sanitizeServers(data.iceServers)
    if (servers.length === 0) return null

    const hasRelay = hasRelayServer(servers)
    const ttlSec = typeof data.ttl === 'number' && data.ttl > 0 ? data.ttl : 600
    return {
      iceServers: servers,
      hasRelay,
      // Senza relay la risposta è comunque utile: porta gli STUN e soprattutto
      // il motivo, che è quello che permette alla UI di proporre l'acquisto
      // invece di dire "non disponibile" e basta.
      source: hasRelay ? 'flectos' : 'stun-only',
      reason: hasRelay ? undefined : (typeof data.reason === 'string' ? (data.reason as IceReason) : 'upstream_error'),
      expiresAt: Date.now() + (hasRelay ? Math.max(ttlSec * 1000 - Math.min(RENEW_MARGIN_MS, Math.floor((ttlSec * 1000) / 2)), 30_000) : STUN_ONLY_RETRY_MS),
    }
  } catch {
    // Endpoint assente (non ancora deployato) o offline: si degrada a STUN e si
    // riprova più tardi. Non è un errore da mostrare.
    return null
  }
}

function overrideConfig(): IceConfig | null {
  const { url, username, credential } = useTurnOverrideStore.getState()
  if (!url) return null
  const server: RTCIceServer = { urls: [url] }
  if (username) server.username = username
  if (credential) server.credential = credential
  const iceServers = [...DEFAULT_STUN, server]
  return {
    iceServers,
    hasRelay: hasRelayServer(iceServers),
    source: 'override',
    expiresAt: Date.now() + OVERRIDE_TTL_MS,
  }
}

function stunOnly(reason: IceReason = 'offline'): IceConfig {
  return {
    iceServers: DEFAULT_STUN,
    hasRelay: false,
    source: 'stun-only',
    reason,
    expiresAt: Date.now() + STUN_ONLY_RETRY_MS,
  }
}

/**
 * Configurazione ICE da passare a `new RTCPeerConnection`. Va richiamata a ogni
 * chiamata, non tenuta in una costante: le credenziali del TURN di Flectos sono
 * effimere (TTL ~10 minuti) e scadono fra una chiamata e l'altra.
 */
export async function resolveIceServers(
  loginMethod: LoginMethod,
  opts: { force?: boolean; retryIfNoRelay?: boolean } = {},
): Promise<IceConfig> {
  const skipCache = opts.force || (opts.retryIfNoRelay && cache !== null && !cache.hasRelay)
  if (!skipCache && cache && Date.now() < cache.expiresAt) return cache

  // L'override dell'utente ha la precedenza e non tocca la rete: chi si è messo il
  // proprio TURN non deve vedere una richiesta al nostro endpoint a ogni chiamata.
  const override = overrideConfig()
  if (override) {
    cache = override
    bumpIceCache()
    return override
  }

  cache = (await fetchFlectosTurn(loginMethod)) ?? stunOnly()
  bumpIceCache()
  return cache
}
