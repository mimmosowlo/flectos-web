// FL-31: il legame fra la risposta di un signer NIP-46 e la richiesta.
//
// `BunkerSigner` garantisce che la risposta arrivi dal bunker giusto (filtro
// `authors`, `#p`) e che corrisponda all'`id` della richiesta. Non garantisce che
// l'evento firmato sia QUELLO che abbiamo chiesto, per QUESTA identità: il nostro
// codice lo pubblicava senza confrontarlo con niente.
//
// Un test non può simulare un bunker ostile end-to-end (servirebbe un relay e un
// signer veri), ma può fissare la proprietà che rende la verifica utile: quali
// differenze sono accettabili e quali no. È lì che si sbaglia — una verifica
// troppo stretta rompe i signer legittimi, una troppo larga non verifica niente.
import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { legaEventoAllaRichiesta } from '../nip46Legame'

const SK = generateSecretKey()
const PK = getPublicKey(SK)
const ALTRA = getPublicKey(generateSecretKey())

const TEMPLATE: EventTemplate = {
  kind: 1,
  content: 'ciao',
  created_at: 1_700_000_000,
  tags: [['p', 'b'.repeat(64)]],
}

/** L'evento firmato che un signer ONESTO restituirebbe. */
function firmato(mod: Partial<EventTemplate> = {}): Event {
  return finalizeEvent({ ...TEMPLATE, ...mod }, SK)
}

describe('legaEventoAllaRichiesta: cosa accetta', () => {
  it('un evento che corrisponde alla richiesta', () => {
    expect(legaEventoAllaRichiesta(TEMPLATE, firmato(), PK)).toEqual({ ok: true })
  })

  it('un `created_at` diverso: il signer lo imposta al momento della firma', () => {
    // Rifiutarlo romperebbe OGNI signer reale: è il comportamento normale.
    const ev = finalizeEvent({ ...TEMPLATE, created_at: TEMPLATE.created_at + 30 }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev, PK)).toEqual({ ok: true })
  })

  it('tag IN PIÙ: alcuni signer aggiungono un tag proprio', () => {
    // `client`, `nonce`: comportamenti previsti dal protocollo. La richiesta deve
    // essere rispettata, non replicata alla lettera.
    const ev = finalizeEvent({ ...TEMPLATE, tags: [...TEMPLATE.tags, ['client', 'amber']] }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev, PK)).toEqual({ ok: true })
  })

  it('la pubkey attesa è confrontata senza distinzione di maiuscole', () => {
    expect(legaEventoAllaRichiesta(TEMPLATE, firmato(), PK.toUpperCase())).toEqual({ ok: true })
  })
})

describe('legaEventoAllaRichiesta: cosa RIFIUTA', () => {
  it('un evento firmato da un\'ALTRA chiave', () => {
    // È il caso che conta di più: pubblicheremmo come nostro un evento di un'altra
    // identità, e ce ne accorgeremmo solo da fuori.
    const altro = finalizeEvent(TEMPLATE, generateSecretKey())
    expect(legaEventoAllaRichiesta(TEMPLATE, altro, PK)).toEqual({ ok: false, motivo: 'pubkey' })
  })

  it('un KIND diverso da quello richiesto', () => {
    // Chiesto un backup (30078), firmato un post (1): l'utente ha approvato altro.
    const ev = finalizeEvent({ ...TEMPLATE, kind: 30078 }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev, PK)).toEqual({ ok: false, motivo: 'kind' })
  })

  it('un CONTENT diverso da quello richiesto', () => {
    const ev = finalizeEvent({ ...TEMPLATE, content: 'un altro messaggio' }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev, PK)).toEqual({ ok: false, motivo: 'content' })
  })

  it('un tag richiesto che manca nella risposta', () => {
    // Un signer che DROPPA un tag cambia il significato dell'evento: per un
    // gruppo o un DM, `p` mancante vuol dire che il messaggio va a nessuno.
    const ev = finalizeEvent({ ...TEMPLATE, tags: [] }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev, PK)).toEqual({ ok: false, motivo: 'tag' })
    const ev2 = finalizeEvent({ ...TEMPLATE, tags: [['p', 'c'.repeat(64)]] }, SK)
    expect(legaEventoAllaRichiesta(TEMPLATE, ev2, PK)).toEqual({ ok: false, motivo: 'tag' })
  })

  it('un evento senza `pubkey`, senza `tags` o malformato', () => {
    const rotto = { ...firmato(), pubkey: undefined } as unknown as Event
    expect(legaEventoAllaRichiesta(TEMPLATE, rotto, PK)).toEqual({ ok: false, motivo: 'pubkey' })
    const senzaTag = { ...firmato(), tags: undefined } as unknown as Event
    expect(legaEventoAllaRichiesta(TEMPLATE, senzaTag, PK)).toEqual({ ok: false, motivo: 'tag' })
  })

  it('un tag con lo stesso nome ma valore diverso', () => {
    // `['p', sbagliato]` non è `['p', giusto]`: il confronto è sull'intera tupla,
    // non sul nome del tag. Con il solo nome, un signer potrebbe cambiare il
    // destinatario di un DM e passare la verifica.
    const ev = finalizeEvent({ ...TEMPLATE, tags: [['p', 'd'.repeat(64)], ['e', 'f'.repeat(64)]] }, SK)
    expect(legaEventoAllaRichiesta({ ...TEMPLATE, tags: [['p', 'd'.repeat(64)], ['e', 'g'.repeat(64)]] }, ev, ALTRA)).toEqual({ ok: false, motivo: 'pubkey' })
    expect(legaEventoAllaRichiesta({ ...TEMPLATE, tags: [['p', 'd'.repeat(64)], ['e', 'g'.repeat(64)]] }, ev, PK)).toEqual({ ok: false, motivo: 'tag' })
  })
})
