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
  supported_nips: [1, 42],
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
}
