// Configurazione ICE (STUN/TURN) per le chiamate NIP-AC.
//
// Tre sorgenti, in ordine di precedenza:
//   1. TURN dell'utente, da Impostazioni (self-host o servizio terzo)
//   2. TURN di Flectos, credenziali effimere da /api/turn/credentials (NIP-98)
//   3. solo STUN — funziona, ma ~20% delle coppie di peer non si aggancia e la
//      modalità "sempre relay" non è disponibile
//
// Perché il TURN non è un optional di comodo: un ICE candidate contiene indirizzo
// IP e porta, e NIP-AC non prevede alcuna offuscazione (niente mDNS, niente
// filtraggio degli host candidate). Senza un TURN utilizzabile non esiste modo di
// nascondere il proprio IP al peer — vedi callSession.ts, che è il posto in cui
// `iceTransportPolicy: 'relay'` viene effettivamente applicato.
//
// Il TURN vede metadati (chi parla con chi, quanto a lungo, quanti byte) ma mai il
// contenuto: il media è cifrato DTLS-SRTP end-to-end e il relay inoltra ciphertext.

import { bytesToHex } from '@noble/hashes/utils'
import { sha256 } from '@noble/hashes/sha256'
import { createNip98AuthEvent, createNip98AuthEventNip07 } from '../nostr/nip96'
import { getSigner, getFreshNip46Signer } from '../nostr/remoteSigner'
import { useSettingsStore } from '../../store/settingsStore'
import type { LoginMethod } from '../../store/authStore'

export const TURN_CREDENTIALS_PATH = '/api/turn/credentials'

// STUN di Flectos: stesso host del coturn, che serve entrambi i ruoli sulla 3478.
export const FLECTOS_STUN = 'stun:turn.flectos.com:3478'

// Fallback indipendente, usato se il nostro STUN non risponde. Cloudflare perché
// l'app parla già con l'infrastruttura Cloudflare (Pages, Worker inbox): non
// aggiunge un terzo osservatore che non vedeva già il traffico. Ogni server STUN
// impara il tuo IP, quindi la lista si tiene corta di proposito.
// Verificato il 2026-09-02: Binding Request → Binding Success (0x0101) sulla 3478.
export const FALLBACK_STUN = 'stun:stun.cloudflare.com:3478'

const DEFAULT_STUN: RTCIceServer[] = [{ urls: [FLECTOS_STUN, FALLBACK_STUN] }]

// Margine di sicurezza sulle credenziali effimere: si rinnovano un minuto prima
// della scadenza reale, così una chiamata che parte sul filo non nasce con
// credenziali già scadute.
const RENEW_MARGIN_MS = 60_000
// Quando il TURN non è disponibile si riprova presto: l'utente può aver appena
// attivato l'entitlement o essere rientrato online.
const STUN_ONLY_RETRY_MS = 5 * 60_000
const OVERRIDE_TTL_MS = 60 * 60_000

export interface IceConfig {
  iceServers: RTCIceServer[]
  /** Almeno un server TURN utilizzabile → "sempre relay" è possibile. */
  hasRelay: boolean
  source: 'override' | 'flectos' | 'stun-only'
  /** Epoch ms oltre il quale questa configurazione va rifatta. */
  expiresAt: number
}

let cache: IceConfig | null = null

/**
 * La stessa configurazione senza i server TURN.
 *
 * Serve a chi RISPONDE: se non ha bisogno di nascondere il proprio indirizzo
 * (niente "sempre relay"), non deve allocare un relay. Un candidate relay che
 * non serve costa un'allocazione sul TURN, e soprattutto rende impossibile
 * prevedere di chi sia il relay che finirà nel percorso — quando entrambi i peer
 * ne offrono uno, sceglie ICE. Lasciando il relay al solo chiamante, il consumo
 * è attribuibile a chi ha iniziato la chiamata.
 *
 * Non è una rinuncia alla connettività: se poi ICE fallisce, callSession
 * rimette il TURN in configurazione e fa un restart (vedi addRelayAndRestart).
 */
export function withoutRelay(config: IceConfig): IceConfig {
  const iceServers = config.iceServers
    .map((s) => ({ ...s, urls: urlsOf(s).filter((u) => !isRelayUrl(u)) }))
    .filter((s) => s.urls.length > 0)
    .map(({ urls, ...rest }) => {
      // Senza URL turn: le credenziali non servono più e non vanno lasciate in
      // giro dentro una config che non le userà.
      void rest
      return { urls } as RTCIceServer
    })
  return { ...config, iceServers, hasRelay: false }
}

/** Da chiamare al logout, al cambio identità e quando cambia il TURN in Impostazioni. */
export function clearIceCache(): void {
  cache = null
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

async function buildAuthEvent(url: string, loginMethod: LoginMethod): Promise<object> {
  // GET senza body: NIP-98 non richiede il tag payload. Il payloadHash resta
  // calcolabile se un domani l'endpoint passa a POST.
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, 'GET', await getFreshNip46Signer())
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, 'GET', getSigner('nip07'))
  return createNip98AuthEvent(url, 'GET')
}

/** Esportata perché serve se l'endpoint passerà a POST; tenuta qui per non duplicare l'hash. */
export function payloadHash(body: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(body)))
}

async function fetchFlectosTurn(loginMethod: LoginMethod): Promise<IceConfig | null> {
  const url = `${location.origin}${TURN_CREDENTIALS_PATH}`
  try {
    const authEvent = await buildAuthEvent(url, loginMethod)
    const res = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}` },
    })
    if (!res.ok) return null
    const data = (await res.json()) as { iceServers?: unknown; ttl?: unknown }
    const servers = sanitizeServers(data.iceServers)
    if (servers.length === 0) return null

    const ttlSec = typeof data.ttl === 'number' && data.ttl > 0 ? data.ttl : 600
    return {
      iceServers: servers,
      hasRelay: hasRelayServer(servers),
      source: 'flectos',
      expiresAt: Date.now() + Math.max(ttlSec * 1000 - RENEW_MARGIN_MS, 30_000),
    }
  } catch {
    // Endpoint assente (non ancora deployato), offline, o entitlement non attivo:
    // non è un errore da mostrare, si degrada a STUN e si riprova più tardi.
    return null
  }
}

function overrideConfig(): IceConfig | null {
  const { turnUrl, turnUsername, turnCredential } = useSettingsStore.getState()
  if (!turnUrl) return null
  const server: RTCIceServer = { urls: [turnUrl] }
  if (turnUsername) server.username = turnUsername
  if (turnCredential) server.credential = turnCredential
  const iceServers = [...DEFAULT_STUN, server]
  return {
    iceServers,
    hasRelay: hasRelayServer(iceServers),
    source: 'override',
    expiresAt: Date.now() + OVERRIDE_TTL_MS,
  }
}

function stunOnly(): IceConfig {
  return {
    iceServers: DEFAULT_STUN,
    hasRelay: false,
    source: 'stun-only',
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
  opts: { force?: boolean } = {},
): Promise<IceConfig> {
  if (!opts.force && cache && Date.now() < cache.expiresAt) return cache

  // L'override dell'utente ha la precedenza e non tocca la rete: chi si è messo il
  // proprio TURN non deve vedere una richiesta al nostro endpoint a ogni chiamata.
  const override = overrideConfig()
  if (override) {
    cache = override
    return override
  }

  cache = (await fetchFlectosTurn(loginMethod)) ?? stunOnly()
  return cache
}
