// NIP-98 (kind:27235) e' l'autenticazione di ogni endpoint firmato del servizio:
// riserva e rinnovo dei nomi, export e cancellazione dell'account, il log
// amministrativo dei reminder. Non aveva un solo test.
//
// Il caso che ha motivato il file e' F-56: il confronto del tag `u` scartava la
// query, quindi una firma catturata restava spendibile su QUALUNQUE parametro
// dello stesso percorso. Su /api/nip05/reminders-log, che filtra per `name`,
// significava leggere gli avvisi di un nome che l'admin non aveva autorizzato.

import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { verifyNip98, sha256Hex } from '../nip98'
import { CODICI } from '../codici'

const SK = generateSecretKey()
const PK = getPublicKey(SK)
const NOW = 1_757_000_000

async function header(over: {
  url?: string
  method?: string
  body?: string
  createdAt?: number
  kind?: number
  payload?: string
  sk?: Uint8Array
} = {}): Promise<string> {
  const body = over.body ?? ''
  const ev = finalizeEvent(
    {
      kind: over.kind ?? 27235,
      created_at: over.createdAt ?? NOW,
      tags: [
        ['u', over.url ?? 'https://flectos.com/api/nip05/reminders-log?name=alice'],
        ['method', over.method ?? 'GET'],
        ['payload', over.payload ?? (await sha256Hex(body))],
      ],
      content: '',
    },
    over.sk ?? SK,
  )
  return 'Nostr ' + btoa(JSON.stringify(ev))
}

const URL_ALICE = 'https://flectos.com/api/nip05/reminders-log?name=alice'
const URL_BOB = 'https://flectos.com/api/nip05/reminders-log?name=bob'

describe('NIP-98, richiesta legittima', () => {
  it('accetta e restituisce la pubkey del firmatario', async () => {
    const r = await verifyNip98(await header(), URL_ALICE, 'GET', '', NOW)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.pubkey).toBe(PK)
  })

  it('il metodo e\' confrontato senza distinzione di maiuscole', async () => {
    const r = await verifyNip98(await header({ method: 'get' }), URL_ALICE, 'GET', '', NOW)
    expect(r.ok).toBe(true)
  })

  it('lo slash finale non conta', async () => {
    const h = await header({ url: 'https://flectos.com/api/blossom/usage/', method: 'POST' })
    const r = await verifyNip98(h, 'https://flectos.com/api/blossom/usage', 'POST', '', NOW)
    expect(r.ok).toBe(true)
  })
})

describe('NIP-98, la query fa parte della firma (F-56)', () => {
  it('una firma per ?name=alice NON vale per ?name=bob', async () => {
    // Il cuore del finding: senza questo controllo, un header catturato apriva
    // ogni altro nome per tutta la finestra di freschezza.
    const r = await verifyNip98(await header({ url: URL_ALICE }), URL_BOB, 'GET', '', NOW)
    expect(r).toMatchObject({ ok: false, code: CODICI.AUTH_URL_MISMATCH })
  })

  it('una firma con query non vale per lo stesso percorso senza query', async () => {
    const nuda = 'https://flectos.com/api/nip05/reminders-log'
    const r = await verifyNip98(await header({ url: URL_ALICE }), nuda, 'GET', '', NOW)
    expect(r).toMatchObject({ ok: false, code: CODICI.AUTH_URL_MISMATCH })
  })

  it('gli stessi parametri in ordine diverso sono richieste diverse', async () => {
    // Riordinarli per farli combaciare riaprirebbe uno spiraglio dello stesso
    // tipo: due stringhe diverse, una sola firma.
    const a = 'https://flectos.com/api/nip05/reminders-log?name=alice&limit=10'
    const b = 'https://flectos.com/api/nip05/reminders-log?limit=10&name=alice'
    const r = await verifyNip98(await header({ url: a }), b, 'GET', '', NOW)
    expect(r).toMatchObject({ ok: false, code: CODICI.AUTH_URL_MISMATCH })
  })

  it('con la query identica passa', async () => {
    const r = await verifyNip98(await header({ url: URL_ALICE }), URL_ALICE, 'GET', '', NOW)
    expect(r.ok).toBe(true)
  })
})

describe('NIP-98, lo schema fa parte del binding (FL-25)', () => {
  it('un header firmato per http:// NON vale per la stessa richiesta in https://', async () => {
    // Host, path e query identici: senza il confronto sullo schema questo header
    // passava. Il binding deve coprire l'URL che il firmatario ha visto.
    const inChiaro = 'http://flectos.com/api/nip05/reminders-log?name=alice'
    const esito = await verifyNip98(await header({ url: inChiaro }), URL_ALICE, 'GET', '', NOW)
    expect(esito.ok).toBe(false)
  })

  it('e viceversa: firmato per https, presentato su http, rifiutato', async () => {
    const inChiaro = 'http://flectos.com/api/nip05/reminders-log?name=alice'
    const esito = await verifyNip98(await header({ url: URL_ALICE }), inChiaro, 'GET', '', NOW)
    expect(esito.ok).toBe(false)
  })

  it('stesso schema: continua a passare (nessuna regressione sul caso buono)', async () => {
    const esito = await verifyNip98(await header(), URL_ALICE, 'GET', '', NOW)
    expect(esito.ok).toBe(true)
  })
})

describe('NIP-98, rifiuti', () => {
  it('header assente', async () => {
    expect(await verifyNip98(null, URL_ALICE, 'GET', '', NOW)).toMatchObject({ code: CODICI.AUTH_MISSING_HEADER })
  })

  it('schema sbagliato', async () => {
    expect(await verifyNip98('Bearer abc', URL_ALICE, 'GET', '', NOW)).toMatchObject({ code: CODICI.AUTH_MALFORMED })
  })

  it('base64 non decodificabile', async () => {
    // Codice DIVERSO da quello dello schema sbagliato: prima erano lo stesso
    // `malformed` con due frasi diverse, e un codice che copre due frasi non è
    // traducibile.
    expect(await verifyNip98('Nostr !!!', URL_ALICE, 'GET', '', NOW)).toMatchObject({ code: CODICI.AUTH_EVENT_UNDECODABLE })
  })

  it('kind diverso da 27235', async () => {
    const r = await verifyNip98(await header({ kind: 1 }), URL_ALICE, 'GET', '', NOW)
    // `dettaglio` porta il kind atteso: il codice dice COSA è andato storto, il
    // dettaglio COSA ci si aspettava, e la frase li unisce lato client.
    expect(r).toMatchObject({ code: CODICI.AUTH_BAD_KIND, dettaglio: '27235' })
  })

  it('firma manomessa', async () => {
    const h = await header()
    const ev = JSON.parse(atob(h.slice(6)))
    ev.sig = ev.sig.slice(0, -2) + (ev.sig.endsWith('00') ? '11' : '00')
    const r = await verifyNip98('Nostr ' + btoa(JSON.stringify(ev)), URL_ALICE, 'GET', '', NOW)
    expect(r).toMatchObject({ code: CODICI.AUTH_BAD_SIGNATURE })
  })

  it.each([
    ['troppo vecchia', NOW - 120],
    ['troppo nel futuro', NOW + 120],
  ])('firma %s', async (_caso, createdAt) => {
    const r = await verifyNip98(await header({ createdAt }), URL_ALICE, 'GET', '', NOW)
    expect(r).toMatchObject({ code: CODICI.AUTH_STALE })
  })

  it('metodo diverso', async () => {
    const r = await verifyNip98(await header({ method: 'GET' }), URL_ALICE, 'POST', '', NOW)
    expect(r).toMatchObject({ code: CODICI.AUTH_METHOD_MISMATCH })
  })

  it('host diverso', async () => {
    const r = await verifyNip98(
      await header({ url: 'https://altro.example/api/nip05/reminders-log?name=alice' }),
      URL_ALICE, 'GET', '', NOW,
    )
    expect(r).toMatchObject({ code: CODICI.AUTH_URL_MISMATCH })
  })

  it('body diverso da quello firmato', async () => {
    // Il tag payload lega la firma al corpo esatto: senza, la stessa firma
    // varrebbe per rinnovare un nome diverso.
    const h = await header({ url: 'https://flectos.com/api/nip05/renew', method: 'POST', body: '{"name":"alice"}' })
    const r = await verifyNip98(h, 'https://flectos.com/api/nip05/renew', 'POST', '{"name":"bob"}', NOW)
    expect(r).toMatchObject({ code: CODICI.AUTH_PAYLOAD_MISMATCH })
  })

  it('tag payload assente', async () => {
    const h = await header()
    const ev = JSON.parse(atob(h.slice(6)))
    ev.tags = ev.tags.filter((t: string[]) => t[0] !== 'payload')
    // Rifirmato: senza, fallirebbe prima sulla firma e il test non direbbe nulla.
    const rifirmato = finalizeEvent({ kind: ev.kind, created_at: ev.created_at, tags: ev.tags, content: ev.content }, SK)
    const r = await verifyNip98('Nostr ' + btoa(JSON.stringify(rifirmato)), URL_ALICE, 'GET', '', NOW)
    expect(r).toMatchObject({ code: CODICI.AUTH_PAYLOAD_MISMATCH })
  })
})
