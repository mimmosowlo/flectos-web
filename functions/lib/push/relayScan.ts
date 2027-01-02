// Scan dei gift wrap (kind:1059) p-taggati per una pubkey, dai relay, DAL WORKER
// (WebSocket via fetch Upgrade + response.webSocket, i Workers non hanno
// `new WebSocket()`). Riusa il pattern di relayQuery.ts. Ritorna solo gli event
// ID (per il dedup del push): il contenuto è opaco e non ci serve.
// Spec: design interno Fase 3 (push gateway) §3.3.

import { checkRelayUrlSsrf } from '../blossom/ssrf'
import { suffissoCasuale } from '../casuale'
import { MAX_PUSH_RELAYS } from './relays'

const HEX64 = /^[0-9a-f]{64}$/i

async function fetchIdsFromRelay(url: string, pubkey: string, timeoutMs: number, limit: number): Promise<string[]> {
  if (!checkRelayUrlSsrf(url).ok) return []
  const httpUrl = url.replace(/^ws/i, 'http')
  const resp = await fetch(httpUrl, { headers: { Upgrade: 'websocket' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  const ws = resp.webSocket
  if (!ws) return []
  ws.accept()

  // FL-61: come in relayQuery, ma qui l'id viaggia nel percorso del push.
  const subId = 'px' + suffissoCasuale(8)
  return await new Promise<string[]>((resolve) => {
    let done = false
    const ids = new Set<string>()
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
      resolve([...ids])
    }
    timer = setTimeout(finish, timeoutMs)
    ws.addEventListener('message', (ev) => {
      try {
        const data = JSON.parse(typeof ev.data === 'string' ? ev.data : '')
        if (!Array.isArray(data)) return
        if (data[0] === 'EVENT' && data[1] === subId) {
          const e = data[2] as { kind?: number; id?: string }
          if (e && e.kind === 1059 && typeof e.id === 'string' && HEX64.test(e.id)) {
            ids.add(e.id)
            if (ids.size >= limit) finish()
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
    ws.send(JSON.stringify(['REQ', subId, { kinds: [1059], '#p': [pubkey], limit }]))
  })
}

/** Event ID dei gift wrap recenti per `pubkey` su più relay (unione). Best-effort. */
export async function fetchRecentGiftWrapIds(
  relays: readonly string[],
  pubkey: string,
  timeoutMs = 4000,
  limit = 40,
): Promise<string[]> {
  if (!HEX64.test(pubkey)) return []
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 40
  const boundedRelays = relays.slice(0, MAX_PUSH_RELAYS)
  const per = await Promise.all(boundedRelays.map((u) => fetchIdsFromRelay(u, pubkey, timeoutMs, safeLimit).catch(() => [])))
  return [...new Set(per.flat())]
}
