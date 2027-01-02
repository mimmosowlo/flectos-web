// POST /api/turn/credentials, credenziali TURN effimere per le chiamate NIP-AC.
//
// Proxy autenticato verso Cloudflare Realtime TURN. Non genera nulla da sé: le
// credenziali le firma Cloudflare, noi verifichiamo chi le chiede e le inoltriamo.
//
// È POST e non GET per lo stesso motivo di /api/entitlement/status: verifyNip98
// lega la firma all'hash del body, quindi un body c'è comunque.
//
// Senza entitlement `calls` la risposta è 200 con i soli STUN e `entitled:false`,
// NON un 401: le chiamate devono continuare a funzionare anche senza il TURN, e la
// UI deve poter proporre l'acquisto invece di mostrare un errore. Il TURN è ciò
// che si paga, non la possibilità di chiamare.
//
// Qui c'era "~80% dei casi si aggancia in diretta": non era un dato misurato, ed è
// stato invalidato dal difetto sulle reti che filtrano il DNS (2026-09-14, vedi
// PUBLIC_STUN più sotto). Non rimetterlo senza una misura.
//
// Il `customIdentifier` di Cloudflare NON viene usato: taggare le credenziali
// con la pubkey manderebbe l'identità Nostr dell'utente nell'analytics di
// Cloudflare, che è il metadato che il resto dell'architettura evita.
// Vedi STUDIO-privacy-chiamate.md §4 e STUDIO-prezzi-turn.md §4.

import { consumeAuthEvent, nowSec, type Env as BaseEnv } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { checkEntitlement } from '../../lib/pay/entitlement'
import { getService } from '../../lib/pay/services'
import { checkAndRecordRate, posInt } from '../../lib/ratelimit'
import { CODICI } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

interface Env extends BaseEnv {
  /** Id della TURN key creata dal dashboard Cloudflare Realtime. */
  TURN_KEY_ID?: string
  /** API token associato alla TURN key. Segreto. */
  TURN_KEY_API_TOKEN?: string
  /** Rilasci TURN consentiti per pubkey nella finestra. Default 30. */
  TURN_RATE_MAX?: string
  /** Ampiezza della finestra del rate-limit, in secondi. Default 3600. */
  TURN_RATE_WINDOW_SEC?: string
}

/**
 * Durata massima delle credenziali TURN (4 ore).
 *
 * Prima era 600 s (10 minuti), ma in WebRTC un'allocazione TURN non può cambiare
 * credenziali senza `setConfiguration` + ICE restart: dopo ~10–15 min Cloudflare
 * rifiutava il Refresh e la chiamata cadeva. 4 ore (ben sotto il tetto 24h di
 * Cloudflare Realtime TURN) coprono tutte le chiamate normali senza interruzioni,
 * restano cappate alla scadenza reale dell'abbonamento (`paid_until`) e sono
 * affiancate dal rinnovo proattivo sul client per chiamate ancora più lunghe.
 */
export const MAX_TTL_SEC = 14_400
export const MIN_TTL_SEC = 60

/** Calcola il TTL TURN effettivo in secondi, senza mai superare `paid_until + grace`. */
export function computeTurnTtlSec(
  paidUntil: number | undefined,
  graceSec: number,
  now: number,
): number {
  if (paidUntil == null) return MAX_TTL_SEC
  const remaining = Math.floor(paidUntil + graceSec - now)
  return Math.min(MAX_TTL_SEC, Math.max(MIN_TTL_SEC, remaining))
}

// STUN pubblico servito anche a chi non ha l'entitlement. Cloudflare perché
// l'app parla già con la sua infrastruttura: nessun osservatore nuovo.
//
// UNO SOLO, di proposito. La 53 stava qui accanto come copertura per le reti
// che filtrano la 3478, ma due STUN nella stessa configurazione condividono il
// socket, e sulle reti che intercettano il DNS la 53 fa sparire anche le
// risposte dell'altro (misurato il 2026-09-14, vedi FILTERED_NET_STUN in
// src/lib/calls/iceServers.ts). I gradini successivi li mette il client, uno
// alla volta, solo se questo non ha prodotto un indirizzo pubblico.
const PUBLIC_STUN = ['stun:stun.cloudflare.com:3478']

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function stunOnly(reason: 'not_entitled' | 'not_configured' | 'upstream_error'): Response {
  return json({ iceServers: [{ urls: PUBLIC_STUN }], ttl: MAX_TTL_SEC, entitled: false, reason }, 200)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  const now = nowSec()

  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401)

  // Dedup dell'event.id: senza, l'header Authorization catturato una volta vale
  // per tutti i 60 s della finestra di freschezza, e ogni replay è un rilascio
  // di credenziali in più verso l'API a consumo di Cloudflare.
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return json(corpoErrore(CODICI.AUTH_REPLAY), 401)

  // Freno a monte della chiamata upstream: con TTL fino a 4h una pubkey
  // legittima fa poche richieste l'ora, quindi 30/ora resta larghissimo per
  // chiamate e cambi rete ma stretto contro un abuso. Il soggetto è la pubkey
  // firmante, non l'IP: l'IP dietro NAT è condiviso e taglierebbe fuori utenti innocenti.
  const consentito = await checkAndRecordRate(
    env.DB,
    {
      bucket: 'turn',
      subject: auth.pubkey,
      max: posInt(env.TURN_RATE_MAX, 30),
      windowSec: posInt(env.TURN_RATE_WINDOW_SEC, 3600),
    },
    now,
  )
  if (!consentito) {
    return json(corpoErrore(CODICI.TURN_CREDENTIALS_RATE_LIMITED), 429)
  }

  const check = await checkEntitlement(env.DB, auth.pubkey, 'calls', now)
  if (!check.active) return stunOnly('not_entitled')

  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    // Ambiente senza TURN configurato (anteprima, sviluppo): si degrada invece
    // di fallire, così il resto delle chiamate resta provabile.
    return stunOnly('not_configured')
  }

  const ttlSec = computeTurnTtlSec(check.paid_until, getService('calls').graceSec, now)

  let upstream: Response
  try {
    upstream = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: ttlSec }),
        signal: AbortSignal.timeout(8_000),
      },
    )
  } catch {
    return stunOnly('upstream_error')
  }
  if (!upstream.ok) return stunOnly('upstream_error')

  let data: { iceServers?: unknown }
  try {
    data = await upstream.json()
  } catch {
    return stunOnly('upstream_error')
  }
  // La forma della risposta di Cloudflare è già `{ iceServers: [...] }`, cioè
  // quella che il client si aspetta. Non la si rimaneggia: il client la
  // sanifica comunque prima di passarla a RTCPeerConnection.
  if (!Array.isArray(data.iceServers) || data.iceServers.length === 0) {
    return stunOnly('upstream_error')
  }

  return json({ iceServers: data.iceServers, ttl: ttlSec, entitled: true, tier: check.tier ?? null }, 200)
}
