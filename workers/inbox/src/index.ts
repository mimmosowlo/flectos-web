// Worker entry del relay inbox. Indirizzamento PER-PUBKEY via path:
//   wss://inbox.flectos.com/<pubkey>  →  DurableObject Inbox(pubkey)
// Ogni utente pubblica il proprio URL nel kind:10050 (DM relay) / kind:10002.

import { Inbox, type Env } from './inbox'

export { Inbox }

const HEX64 = /^[0-9a-f]{64}$/

const NIP11 = {
  name: 'Flectos Inbox',
  description: 'Relay personale con retention (inbox NIP-17). Indirizzato per-pubkey: /<pubkey>.',
  software: 'flectos-inbox',
  version: '0.1.0',
  // 1 (protocollo), 17 (DM privati), 42 (AUTH: solo il titolare legge),
  // 59 (gift wrap: accetta kind:1059 #p==titolare da chiunque). Annunciare 17/59
  // fa sì che i client DM (Yakihonne, ecc.) riconoscano l'host come DM relay valido
  // quando compare nel kind:10050. NON annunciamo 40: la scadenza è la nostra
  // retention SLA, non il tag `expiration` del client.
  supported_nips: [1, 17, 42, 59],
  // NIP-11 limitation. NB: NIENTE auth_required — le SCRITTURE sono aperte (chiunque
  // deposita un gift wrap per il titolare senza autenticarsi); è solo la LETTURA a
  // richiedere AUTH (gestita col CLOSED 'auth-required'). Annunciare auth_required
  // farebbe rifiutare l'invio dei DM ai mittenti. restricted_writes segnala che non
  // ogni evento è accettato (solo titolare o gift wrap a lui).
  limitation: {
    restricted_writes: true,
    max_message_length: 128 * 1024,
  },
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const pubkey = url.pathname.replace(/^\/+/, '').split('/')[0].toLowerCase()
    if (!HEX64.test(pubkey)) {
      return new Response('Flectos inbox: manca un pubkey esadecimale nel path (/<pubkey>).', { status: 400 })
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      // Documento info relay NIP-11 (utile ai client che lo richiedono).
      if (request.headers.get('Accept') === 'application/nostr+json') {
        return new Response(JSON.stringify(NIP11), {
          headers: { 'Content-Type': 'application/nostr+json', 'Access-Control-Allow-Origin': '*' },
        })
      }
      return new Response('Flectos inbox relay — connettersi via WebSocket a wss://<host>/<pubkey>.', { status: 426 })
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
