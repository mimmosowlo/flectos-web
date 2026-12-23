// Pubblicazione di un evento Nostr sui relay via WebSocket DAL WORKER.
//
// I Cloudflare Workers non espongono il costruttore `new WebSocket(url)` per le
// connessioni in uscita: si apre un WS facendo `fetch` con header
// `Upgrade: websocket` e usando `response.webSocket` (poi `.accept()`).
// Protocollo relay: si manda ["EVENT", <event>] e si aspetta ["OK", id, ok, ...].

import { apriWebSocketRelay } from './relayUpgrade'
import { checkRelayUrlSsrf } from './blossom/ssrf'

export interface PublishResult {
  ok: number // quanti relay hanno accettato (OK true)
  tried: number
}

/** Pubblica `event` su tutti i relay (in parallelo). Successo = almeno un OK. */
export async function publishToRelays(relays: string[], event: unknown, timeoutMs = 5000): Promise<PublishResult> {
  const uniq = [...new Set(relays)]
  const results = await Promise.all(uniq.map((u) => publishOne(u, event, timeoutMs).catch(() => false)))
  return { ok: results.filter(Boolean).length, tried: uniq.length }
}

async function publishOne(url: string, event: unknown, timeoutMs: number): Promise<boolean> {
  // Stessa ragione di relayQuery: l'URL non è nostro e il fetch parte dal
  // Worker. La guardia c'era, semplicemente non era collegata qui.
  const guard = checkRelayUrlSsrf(url)
  if (!guard.ok) return false
  // ws(s):// -> http(s):// per l'handshake di upgrade.
  const httpUrl = url.replace(/^ws/i, 'http')
  const ws = await apriWebSocketRelay(httpUrl, timeoutMs)
  if (!ws) return false
  ws.accept()

  const id = (event as { id?: string }).id
  return await new Promise<boolean>((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout>
    const finish = (v: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        /* già chiuso */
      }
      resolve(v)
    }
    timer = setTimeout(() => finish(false), timeoutMs)
    ws.addEventListener('message', (ev) => {
      try {
        const data = JSON.parse(typeof ev.data === 'string' ? ev.data : '')
        if (Array.isArray(data) && data[0] === 'OK' && data[1] === id) finish(data[2] === true)
      } catch {
        /* messaggio non-OK: ignora */
      }
    })
    ws.addEventListener('close', () => finish(false))
    ws.addEventListener('error', () => finish(false))
    ws.send(JSON.stringify(['EVENT', event]))
  })
}
