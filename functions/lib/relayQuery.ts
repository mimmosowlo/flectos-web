// Lettura di eventi dai relay via WebSocket DAL WORKER (REQ/EVENT/EOSE).
// Speculare a relayPublish.ts, ma in lettura. Serve a scoprire la DM relay list
// del destinatario (NIP-17 kind:10050), così il gift wrap di reminder finisce
// sui relay dove l'utente legge davvero i DM, non solo su quelli di default.
//
// Apertura WS come in relayPublish.ts: fetch con header Upgrade:websocket +
// response.webSocket (i Workers non hanno `new WebSocket()` in uscita).

import { apriWebSocketRelay } from './relayUpgrade'
import { verifyEvent, type Event } from 'nostr-tools'
import { checkRelayUrlSsrf } from './blossom/ssrf'
import { suffissoCasuale } from './casuale'

/**
 * Scopre la lista relay-per-DM (NIP-17 kind:10050) di `pubkeyHex` interrogando
 * `queryRelays`. Ritorna le URL wss:// dei tag `relay` dell'evento 10050 più
 * recente e VALIDO (firma verificata + autore corretto: un relay non deve poter
 * dirottare i gift wrap su relay che controlla lui). [] se non trovato.
 */
export async function fetchDmRelayList(
  queryRelays: string[],
  pubkeyHex: string,
  timeoutMs = 5000,
): Promise<string[]> {
  const uniq = [...new Set(queryRelays)].slice(0, 8)
  const events = await Promise.all(
    uniq.map((u) => fetchOne10050(u, pubkeyHex, timeoutMs).catch(() => null)),
  )

  // Tra i 10050 validi raccolti dai vari relay, tieni il più recente.
  let best: Event | null = null
  for (const ev of events) {
    if (ev && (!best || ev.created_at > best.created_at)) best = ev
  }
  if (!best) return []

  const relays = best.tags
    .filter((t) => t[0] === 'relay' && typeof t[1] === 'string' && checkRelayUrlSsrf(t[1]).ok)
    .map((t) => t[1])
  return [...new Set(relays)].slice(0, 8)
}

async function fetchOne10050(url: string, pubkeyHex: string, timeoutMs: number): Promise<Event | null> {
  // L'URL arriva dalla lista relay di un utente: input non fidato, e da qui
  // parte un fetch in uscita dal Worker. La guardia SSRF esisteva già ma era
  // cablata solo in mirror.ts.
  const guard = checkRelayUrlSsrf(url)
  if (!guard.ok) return null
  // ws(s):// -> http(s):// per l'handshake di upgrade.
  const httpUrl = url.replace(/^ws/i, 'http')
  const ws = await apriWebSocketRelay(httpUrl, timeoutMs)
  if (!ws) return null
  ws.accept()

  // FL-61: un id di sottoscrizione prevedibile e' un metadato che collega due
  // sottoscrizioni allo stesso client. Vedi `lib/casuale.ts`.
  const subId = 'dm' + suffissoCasuale(8)
  return await new Promise<Event | null>((resolve) => {
    let done = false
    let newest: Event | null = null
    let timer: ReturnType<typeof setTimeout>
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        /* già chiuso */
      }
      resolve(newest)
    }
    timer = setTimeout(finish, timeoutMs)
    ws.addEventListener('message', (ev) => {
      try {
        const data = JSON.parse(typeof ev.data === 'string' ? ev.data : '')
        if (!Array.isArray(data)) return
        if (data[0] === 'EVENT' && data[1] === subId) {
          const e = data[2] as Event
          // Difesa: solo 10050 dell'autore atteso e con firma valida.
          if (e.kind === 10050 && e.pubkey === pubkeyHex && verifyEvent(e)) {
            if (!newest || e.created_at > newest.created_at) newest = e
          }
        } else if (data[0] === 'EOSE' && data[1] === subId) {
          finish()
        }
      } catch {
        /* messaggio non parsabile: ignora */
      }
    })
    ws.addEventListener('close', finish)
    ws.addEventListener('error', finish)
    ws.send(JSON.stringify(['REQ', subId, { kinds: [10050], authors: [pubkeyHex], limit: 1 }]))
  })
}
