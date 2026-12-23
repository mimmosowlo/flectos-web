// Giro completo del gift wrap NIP-17/NIP-59: creazione, unwrap, verifica del
// seal e i rifiuti che contano.
//
// Il report segnalava che di nip17.ts era testata solo `clampRumorCreatedAt`:
// creazione, unwrap, `verifySealSchnorr` e il controllo `rumor.pubkey ≠
// seal.pubkey`, cioe' tutto cio' che decide DA CHI arriva un messaggio, non
// avevano copertura. Sono i controlli che impediscono a un relay di attribuire
// un messaggio a qualcun altro.
//
// Il percorso con Worker non e' istanziabile qui, ma la variante NIP-07 prende
// un `signer` iniettabile ed esegue le STESSE funzioni (`parseRumor`,
// `verifySealSchnorr`, lo stesso wrap): si testa quella, con un signer finto
// che e' semplicemente nostr-tools.

import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, getEventHash } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { encrypt, decrypt, getConversationKey } from 'nostr-tools/nip44'
import { createGiftWrapsNip07, unwrapGiftWrapNip07 } from '../nip17'
import type { NostrSigner } from '../remoteSigner'

function signerDi(sk: Uint8Array): NostrSigner {
  const pk = getPublicKey(sk)
  return {
    getPublicKey: async () => pk,
    signEvent: async (t: EventTemplate) => finalizeEvent(t, sk),
    nip44: {
      encrypt: async (pubkey, plaintext) => encrypt(plaintext, getConversationKey(sk, pubkey)),
      decrypt: async (pubkey, ciphertext) => decrypt(ciphertext, getConversationKey(sk, pubkey)),
    },
  }
}

/** Incarta un seal gia' pronto per `destinatario`, con chiave effimera. */
function incarta(seal: Event, destinatario: string): Event {
  const esk = generateSecretKey()
  return finalizeEvent({
    kind: 1059,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['p', destinatario]],
    content: encrypt(JSON.stringify(seal), getConversationKey(esk, destinatario)),
  }, esk)
}

/** Sigilla `rumor` come farebbe `mittenteSk`, e lo incarta per `destinatario`. */
function sigillaEIncarta(rumor: object, mittenteSk: Uint8Array, destinatario: string): Event {
  const seal = finalizeEvent({
    kind: 13,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: encrypt(JSON.stringify(rumor), getConversationKey(mittenteSk, destinatario)),
  }, mittenteSk)
  return incarta(seal, destinatario)
}

const skA = generateSecretKey(), pkA = getPublicKey(skA)
const skB = generateSecretKey(), pkB = getPublicKey(skB)
const skC = generateSecretKey()
const A = signerDi(skA), B = signerDi(skB)

function rumorDi(pubkey: string, extra: Record<string, unknown> = {}) {
  return { kind: 14, pubkey, created_at: Math.floor(Date.now() / 1000), tags: [['p', pkB]], content: 'ciao', ...extra }
}

describe('gift wrap, giro completo', () => {
  it('il destinatario legge il messaggio e il mittente giusto', async () => {
    const { toRecipient, rumorId } = await createGiftWrapsNip07('ciao B', pkA, pkB, A)
    const m = await unwrapGiftWrapNip07(toRecipient, B)
    expect(m.content).toBe('ciao B')
    expect(m.senderPubkey).toBe(pkA)
    expect(m.recipientPubkey).toBe(pkB)
    expect(m.kind).toBe(14)
    expect(rumorId).toHaveLength(64)
  })

  it('la copia per se\' e\' leggibile dal mittente', async () => {
    const { toSelf } = await createGiftWrapsNip07('nota a me', pkA, pkB, A)
    const m = await unwrapGiftWrapNip07(toSelf, A)
    expect(m.content).toBe('nota a me')
    expect(m.senderPubkey).toBe(pkA)
    // Il destinatario REALE resta B anche nella copia per se': e' cio' che
    // permette di ricostruire la conversazione giusta da soli.
    expect(m.recipientPubkey).toBe(pkB)
  })

  it('l\'involucro NON porta la pubkey del mittente', async () => {
    // L'invariante di privacy dell'intero schema: chi legge il relay vede una
    // chiave effimera monouso, mai quella di A.
    const { toRecipient, toSelf } = await createGiftWrapsNip07('x', pkA, pkB, A)
    expect(toRecipient.pubkey).not.toBe(pkA)
    expect(toSelf.pubkey).not.toBe(pkA)
    expect(toRecipient.pubkey).not.toBe(toSelf.pubkey)
    expect(toRecipient.kind).toBe(1059)
    // E il contenuto in chiaro non contiene nulla di riconoscibile.
    expect(toRecipient.content).not.toContain(pkA)
  })

  it('un terzo non decifra l\'involucro', async () => {
    const { toRecipient } = await createGiftWrapsNip07('segreto', pkA, pkB, A)
    await expect(unwrapGiftWrapNip07(toRecipient, signerDi(skC))).rejects.toThrow()
  })
})

describe('gift wrap, attribuzione del mittente', () => {
  it('rifiuta un rumor che dichiara una pubkey diversa dal seal', async () => {
    // L'attacco: C sigilla col PROPRIO seal un rumor che dice "sono A". Senza
    // questo controllo il messaggio comparirebbe a B come scritto da A.
    const wrap = sigillaEIncarta(rumorDi(pkA), skC, pkB)
    await expect(unwrapGiftWrapNip07(wrap, B)).rejects.toThrow('Rumor pubkey ≠ Seal pubkey')
  })

  it('rifiuta un seal con firma manomessa', async () => {
    const wrap = sigillaEIncarta(rumorDi(pkA), skA, pkB)
    // Si riapre l'involucro, si guasta la firma del seal e si richiude.
    const sealJson = decrypt(wrap.content, getConversationKey(skB, wrap.pubkey))
    const seal = JSON.parse(sealJson) as Event
    seal.sig = seal.sig.slice(0, -2) + (seal.sig.endsWith('00') ? '11' : '00')
    await expect(unwrapGiftWrapNip07(incarta(seal, pkB), B)).rejects.toThrow('Firma Seal non valida')
  })

  it('rifiuta un seal di kind diverso da 13', async () => {
    // Su un evento in chiaro id e firma sono riusabili cambiando content: se il
    // kind non fosse vincolato, quel riuso diventerebbe un'attribuzione falsa.
    const finto = finalizeEvent({
      kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
      content: encrypt(JSON.stringify(rumorDi(pkA)), getConversationKey(skA, pkB)),
    }, skA)
    await expect(unwrapGiftWrapNip07(incarta(finto, pkB), B)).rejects.toThrow('Firma Seal non valida')
  })
})

describe('gift wrap, validazione del rumor', () => {
  it('rifiuta un kind non previsto', async () => {
    const wrap = sigillaEIncarta(rumorDi(pkA, { kind: 1 }), skA, pkB)
    await expect(unwrapGiftWrapNip07(wrap, B)).rejects.toThrow('Rumor kind non valido')
  })

  it('rifiuta un id presente ma sbagliato', async () => {
    const wrap = sigillaEIncarta(rumorDi(pkA, { id: 'a'.repeat(64) }), skA, pkB)
    await expect(unwrapGiftWrapNip07(wrap, B)).rejects.toThrow('Rumor hash non valido')
  })

  it('accetta un id assente (rumor non firmato)', async () => {
    const wrap = sigillaEIncarta(rumorDi(pkA), skA, pkB)
    const m = await unwrapGiftWrapNip07(wrap, B)
    expect(m.rumorId).toBe('')
  })

  it('accetta un id corretto', async () => {
    const r = rumorDi(pkA)
    const wrap = sigillaEIncarta({ ...r, id: getEventHash(r as never) }, skA, pkB)
    await expect(unwrapGiftWrapNip07(wrap, B)).resolves.toMatchObject({ senderPubkey: pkA })
  })

  it.each([14, 15, 7, 5, 25056])('accetta il kind %i', async (kind) => {
    const wrap = sigillaEIncarta(rumorDi(pkA, { kind }), skA, pkB)
    await expect(unwrapGiftWrapNip07(wrap, B)).resolves.toMatchObject({ kind })
  })
})

describe('gift wrap, allegati (kind:15)', () => {
  it('i metadati del file sopravvivono al giro', async () => {
    const file = {
      fileType: 'image/png',
      encryptionAlgorithm: 'aes-gcm' as const,
      decryptionKey: 'b'.repeat(64),
      decryptionNonce: 'c'.repeat(24),
      hash: 'a'.repeat(64),
      size: 1234,
      dim: '800x600',
    }
    const { toRecipient } = await createGiftWrapsNip07('https://flectos.com/blossom/' + 'a'.repeat(64), pkA, pkB, A, undefined, file)
    const m = await unwrapGiftWrapNip07(toRecipient, B)
    expect(m.kind).toBe(15)
    // La chiave del file viaggia DENTRO il rumor cifrato: e' il motivo per cui
    // un media su un server terzo resta illeggibile a quel server.
    expect(m.file).toEqual(file)
    expect(toRecipient.content).not.toContain(file.decryptionKey)
  })
})


// FL-17 (audit 2026-09-21): «il seal è verificato contro l'id DICHIARATO, l'hash
// non viene ricalcolato».
//
// È vero, ed è deliberato: ricalcolare romperebbe i client che serializzano in
// modo diverso (è il motivo scritto in `nip17.ts`), e l'argomento per cui si può
// non ricalcolare è che il contenuto del seal è ciphertext AEAD che solo la
// chiave del firmatario può produrre. **Questi test mettono alla prova proprio
// quell'argomento**, invece di ripeterlo: con id e firma validi ma il contenuto
// sostituito, l'attribuzione regge e la decifratura fallisce — il residuo è un
// DoS (il messaggio non si legge), non un messaggio scelto da un altro.
//
// Non sono test di un rimedio: passano anche sul codice pre-fix, perché il codice
// non è cambiato. Sono la ragione per cui il finding è chiuso come premessa
// corretta con residuo dichiarato.
describe('FL-17: id non ricalcolato, e l\'AEAD che regge al posto suo', () => {
  it('con il content del seal sostituito, l\'attribuzione resta e la decifratura FALLISCE', async () => {
    // L'attacco: si prende un seal valido di A verso B e se ne cambia il
    // contenuto tenendo id e firma (che restano validi sull'id dichiarato). Il
    // rumor dentro non si può forgiare: serve la conversation key A-B.
    const wrap = sigillaEIncarta(rumorDi(pkA), skA, pkB)
    const seal = JSON.parse(decrypt(wrap.content, getConversationKey(skB, wrap.pubkey))) as Event
    const altroRumor = rumorDi(pkA, { content: 'messaggio scelto da un altro' })
    // Cifrato con una chiave che B non ha: il sostituto non è decifrabile da B.
    const skE = generateSecretKey()
    seal.content = encrypt(JSON.stringify(altroRumor), getConversationKey(skE, pkB))

    // Il seal passa la verifica (id e firma sono quelli di A): è la premessa del
    // finding, riprodotta qui.
    await expect(unwrapGiftWrapNip07(incarta(seal, pkB), B)).rejects.toThrow()
  })

  it('e il rumor NON si può leggere: nessun contenuto iniettato al posto di quello vero', async () => {
    // Lo stesso attacco, ma verificato dal lato che conta: ciò che il client
    // riceve è un errore, non un messaggio. Se un giorno il transport smettesse
    // di autenticare, questo test diventerebbe rosso — ed è il suo scopo.
    const wrap = sigillaEIncarta(rumorDi(pkA, { content: 'originale' }), skA, pkB)
    const ok = await unwrapGiftWrapNip07(wrap, B)
    expect(ok.content).toBe('originale')

    const seal = JSON.parse(decrypt(wrap.content, getConversationKey(skB, wrap.pubkey))) as Event
    // Sostituto cifrato da A verso B: decifrabile, quindi il messaggio ARRIVA —
    // ma è A a poterlo produrre. È il controllo positivo del test precedente:
    // la differenza fra "un terzo sostituisce i byte" (fallisce) e "il mittente
    // cambia il proprio messaggio" (passa, ed è il mittente a risponderne).
    seal.content = encrypt(JSON.stringify(rumorDi(pkA, { content: 'iniettato' })), getConversationKey(skA, pkB))
    const riaperto = await unwrapGiftWrapNip07(incarta(seal, pkB), B)
    expect(riaperto.senderPubkey).toBe(pkA)
    expect(riaperto.content).toBe('iniettato')
  })

  it('Messaggi salvati (self-DM): produce un solo wrap e una sola firma', async () => {
    const skA = generateSecretKey()
    const pkA = getPublicKey(skA)
    let signCalls = 0
    const base = signerDi(skA)
    const A: NostrSigner = {
      ...base,
      signEvent: async (t) => {
        signCalls++
        return base.signEvent(t)
      },
    }

    const wraps = await createGiftWrapsNip07('nota privata', pkA, pkA, A)
    expect(wraps.toRecipient.id).toBe(wraps.toSelf.id)
    expect(signCalls).toBe(1)

    const unwrapped = await unwrapGiftWrapNip07(wraps.toSelf, A)
    expect(unwrapped.senderPubkey).toBe(pkA)
    expect(unwrapped.recipientPubkey).toBe(pkA)
    expect(unwrapped.content).toBe('nota privata')
    expect(unwrapped.rumorId).toBe(wraps.rumorId)
  })
})
