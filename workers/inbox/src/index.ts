// Worker entry del relay inbox. Indirizzamento PER-PUBKEY via path:
//   wss://inbox.flectos.com/<pubkey>  →  DurableObject Inbox(pubkey)
// Ogni utente pubblica il proprio URL nel kind:10050 (DM relay) / kind:10002.

import { Inbox, type Env } from './inbox'

export { Inbox }

const PATH_HEX64 = /^\/([0-9a-fA-F]{64})$/
const PATH_INTERNAL_WIPE = /^\/internal\/wipe\/([0-9a-fA-F]{64})$/
const TEXT_ENCODER = new TextEncoder()

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = TEXT_ENCODER.encode(a)
  const bb = TEXT_ENCODER.encode(b)
  if (ab.byteLength !== bb.byteLength) return false
  let diff = 0
  for (let i = 0; i < ab.byteLength; i++) diff |= ab[i] ^ bb[i]
  return diff === 0
}
const NO_INDEX_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
}

const IP_UPGRADE_WINDOW_MS = 60_000
const IP_UPGRADE_MAX = 60
const IP_UPGRADE_MAP_CAP = 10_000

/** Limiter leggero per-isolate sugli upgrade WS (zero subrequest sul piano Free). */
export class IpUpgradeLimiter {
  private hits = new Map<string, number[]>()

  constructor(
    private readonly max = IP_UPGRADE_MAX,
    private readonly windowMs = IP_UPGRADE_WINDOW_MS,
    private readonly cap = IP_UPGRADE_MAP_CAP,
  ) {}

  allow(ip: string, nowMs = Date.now()): boolean {
    const prev = this.hits.get(ip) ?? []
    const active = prev.filter((t) => nowMs - t < this.windowMs)
    if (active.length >= this.max) {
      this.hits.set(ip, active)
      return false
    }
    active.push(nowMs)
    if (this.hits.has(ip)) this.hits.delete(ip)
    this.hits.set(ip, active)
    while (this.hits.size > this.cap) {
      const oldest = this.hits.keys().next().value
      if (oldest === undefined) break
      this.hits.delete(oldest)
    }
    return true
  }

  reset(): void {
    this.hits.clear()
  }
}

const ipUpgradeLimiter = new IpUpgradeLimiter()

export function resetIpUpgradeLimiterForTests(): void {
  ipUpgradeLimiter.reset()
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const wipeMatch = PATH_INTERNAL_WIPE.exec(url.pathname)
    if (wipeMatch && request.method === 'POST') {
      if (!env.PUSH_NOTIFY_SECRET) {
        return new Response('not configured', { status: 503, headers: NO_INDEX_HEADERS })
      }
      const auth = request.headers.get('Authorization') ?? ''
      const m = /^Bearer\s+(.+)$/i.exec(auth)
      if (!m || !timingSafeEqualStr(m[1].trim(), env.PUSH_NOTIFY_SECRET)) {
        return new Response('unauthorized', { status: 401, headers: NO_INDEX_HEADERS })
      }
      const targetPubkey = wipeMatch[1].toLowerCase()
      const stub = env.INBOX.get(env.INBOX.idFromName(targetPubkey))
      return stub.fetch(new Request(`${url.origin}/internal/wipe`, { method: 'POST' }))
    }

    const match = PATH_HEX64.exec(url.pathname)
    if (!match) {
      return new Response('Flectos inbox: path non valido (atteso /<pubkey-64-hex>).', {
        status: 400,
        headers: NO_INDEX_HEADERS,
      })
    }
    const pubkey = match[1].toLowerCase()

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      // CF-02: niente documento NIP-11 HTTP 200 sui path utente /<64-hex>.
      return new Response('Flectos inbox relay, connettersi via WebSocket.', {
        status: 426,
        headers: NO_INDEX_HEADERS,
      })
    }

    const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown'
    if (!ipUpgradeLimiter.allow(clientIp)) {
      return new Response('Troppe richieste di connessione, riprova fra poco.', {
        status: 429,
        headers: { ...NO_INDEX_HEADERS, 'Retry-After': '60' },
      })
    }

    // Instrada verso il DO dedicato a questo pubkey.
    const stub = env.INBOX.get(env.INBOX.idFromName(pubkey))
    return stub.fetch(request)
  },

  // Cron Trigger (#22): a intervallo fisso innesca il push tick sulle Pages, così le
  // notifiche degli account SENZA inbox (che ricevono via cron, non event-driven)
  // arrivano con bassa latenza. Solo una fetch autenticata: la logica (scan relay +
  // web push) vive in /api/push/tick. No-op se URL o secret non configurati.
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const url = env.PUSH_TICK_URL
    const secret = env.PUSH_NOTIFY_SECRET
    if (!url || !secret) return
    ctx.waitUntil(
      fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })
        .then(() => undefined)
        .catch(() => undefined),
    )
  },
}
