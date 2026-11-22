// FL-24 — l'evento di auth NIP-98 deve essere UNICO per richiesta, non "unico
// per secondo".
//
// Il difetto: l'evento ha `created_at` in SECONDI e i tag erano solo `u`,
// `method`, `payload`. Due richieste identiche partite nello stesso secondo
// producevano quindi lo stesso template, e siccome la firma Schnorr e'
// deterministica, lo STESSO `id`. Non si notava finche' il server non consumava
// gli eventi; da quando li consuma (`used_auth_events`, 401 AUTH_REPLAY), la
// seconda richiesta veniva rifiutata: un doppio clic su "Revoca", o due
// componenti che chiedono lo stesso servizio nello stesso istante, mostravano
// all'utente un errore su un'operazione riuscita.
//
// Il test verifica l'invariante VERO — due eventi per la stessa richiesta nello
// stesso secondo hanno id diversi — firmando per davvero con nostr-tools, e
// documenta il meccanismo ricostruendo la lista di tag di PRIMA (senza `nonce`):
// quei due eventi hanno lo stesso id, ed e' esattamente quello che il tag
// impedisce.
//
// Il gemello Android e' `Nip98AuthTagsTest.kt`, che verifica la stessa cosa sui
// tag di `Nip17.createNip98AuthEventAny`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import type { NostrSigner } from '../remoteSigner'
import { createNip98AuthEvent, createNip98AuthEventNip07 } from '../nip96'

/** Il template che il client passa al firmatario (prima della firma). */
interface Template {
  kind: number
  content: string
  created_at: number
  tags: string[][]
}

// Il Web Worker non esiste in Node: il finto `signEvent` restituisce il template
// ricevuto (i tag sono quello che interessa), la firma non serve.
const { stato } = vi.hoisted(() => ({ stato: { template: null as Template | null } }))

vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    signEvent: async (t: Template) => {
      stato.template = t
      return { ...t, id: 'a'.repeat(64), pubkey: 'b'.repeat(64), sig: 'c'.repeat(128) }
    },
  }),
}))

const URL_AUTH = 'https://flectos.com/api/nip05/names'
const SECONDO_FISSO = 1_760_000_000 // un secondo qualunque, ma lo stesso per tutti

/** Un firmatario NIP-07 vero (nostr-tools), non un finto: serve l'id reale. */
function firmatario(): NostrSigner {
  const sk = generateSecretKey()
  return {
    getPublicKey: async () => getPublicKey(sk),
    signEvent: async (t: Template) => finalizeEvent(t, sk) as unknown as Event,
  } as unknown as NostrSigner
}

/** Il valore del tag `nonce`, o undefined. */
function nonce(tags: string[][]): string | undefined {
  return tags.find((t) => t[0] === 'nonce')?.[1]
}

beforeEach(() => {
  stato.template = null
  vi.spyOn(Date, 'now').mockReturnValue(SECONDO_FISSO * 1000)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('FL-24, il nonce rende unico l’evento di auth', () => {
  it('due eventi per la stessa richiesta nello stesso secondo hanno id diversi', async () => {
    const signer = firmatario()
    const uno = (await createNip98AuthEventNip07(URL_AUTH, 'GET', signer, 'e'.repeat(64))) as Event
    const due = (await createNip98AuthEventNip07(URL_AUTH, 'GET', signer, 'e'.repeat(64))) as Event

    // Stesso secondo, stesso url, stesso metodo, stesso payload: era qui che
    // collidevano.
    expect(uno.created_at).toBe(SECONDO_FISSO)
    expect(due.created_at).toBe(SECONDO_FISSO)
    expect(uno.id).not.toBe(due.id)
    expect(nonce(uno.tags)).toMatch(/^[0-9a-f]{32}$/)
    expect(nonce(uno.tags)).not.toBe(nonce(due.tags))
  })

  it('documenta il meccanismo: senza il tag `nonce` gli id coincidono', async () => {
    // La lista di tag di PRIMA del fix, per mostrare che il difetto era reale e
    // che e' il nonce — non un'altra differenza — a risolverlo.
    const sk = generateSecretKey()
    const tagsVecchi = [['u', URL_AUTH], ['method', 'GET'], ['payload', 'e'.repeat(64)]]
    const uno = finalizeEvent({ kind: 27235, content: '', created_at: SECONDO_FISSO, tags: tagsVecchi }, sk)
    const due = finalizeEvent({ kind: 27235, content: '', created_at: SECONDO_FISSO, tags: tagsVecchi }, sk)
    expect(uno.id).toBe(due.id)
  })

  it('i tag che il server verifica restano intatti e nell’ordine', async () => {
    await createNip98AuthEvent(URL_AUTH, 'GET', 'e'.repeat(64))
    const t = stato.template!
    expect(t.kind).toBe(27235)
    expect(t.content).toBe('')
    expect(t.tags.slice(0, 3)).toEqual([['u', URL_AUTH], ['method', 'GET'], ['payload', 'e'.repeat(64)]])
    expect(nonce(t.tags)).toMatch(/^[0-9a-f]{32}$/)
  })

  it('senza body non si inventa un tag `payload` (ma il nonce c’è comunque)', async () => {
    await createNip98AuthEvent(URL_AUTH, 'GET')
    const t = stato.template!
    expect(t.tags.map((x) => x[0])).toEqual(['u', 'method', 'nonce'])
  })

  it('200 eventi consecutivi hanno 200 nonce diversi', async () => {
    const signer = firmatario()
    const visti = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const ev = (await createNip98AuthEventNip07(URL_AUTH, 'POST', signer, 'f'.repeat(64))) as Event
      visti.add(nonce(ev.tags)!)
    }
    expect(visti.size).toBe(200)
    expect(visti.has(undefined as unknown as string)).toBe(false)
  })

  it('il percorso worker (chiave locale) mette il nonce', async () => {
    await createNip98AuthEvent('https://flectos.com/api/blossom/usage', 'POST', 'a'.repeat(64))
    expect(nonce(stato.template!.tags)).toMatch(/^[0-9a-f]{32}$/)
  })
})
