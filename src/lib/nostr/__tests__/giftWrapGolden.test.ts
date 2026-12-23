// Payload d'oro condiviso web↔Android.
//
// E' un gift wrap kind:1059 VERO, prodotto una volta dal client web e
// congelato: chiavi, nonce, timestamp e firme sono fissi. Web e Android devono
// spacchettarlo ottenendo esattamente lo stesso risultato.
//
// Perche' e' il test piu' redditizio del lotto: le due implementazioni parlano
// lo stesso protocollo ma non condividono una riga di codice, e finora nulla
// verificava che producessero lo stesso significato dagli stessi byte. Un
// difetto di serializzazione, di padding o di ordine dei tag su un solo lato
// rompe le conversazioni FRA le piattaforme, dove nessun test per-piattaforma
// puo' vederlo. L'audit stimava che una fixture cosi' avrebbe intercettato da
// sola tre dei suoi finding.
//
// Il gemello Android sta in app/src/test/.../GiftWrapGoldenTest.kt e legge lo
// STESSO file. Se lo cambi qui, va rigenerato e copiato di la'.

import { describe, it, expect } from 'vitest'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import type { EventTemplate, Event } from 'nostr-tools'
import { encrypt, decrypt, getConversationKey } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils.js'
import { unwrapGiftWrapNip07 } from '../nip17'
import type { NostrSigner } from '../remoteSigner'
import golden from './fixtures/giftwrap.golden.json'

function signerDi(secHex: string): NostrSigner {
  const sk = hexToBytes(secHex)
  return {
    getPublicKey: async () => getPublicKey(sk),
    signEvent: async (t: EventTemplate) => finalizeEvent(t, sk),
    nip44: {
      encrypt: async (pubkey, plaintext) => encrypt(plaintext, getConversationKey(sk, pubkey)),
      decrypt: async (pubkey, ciphertext) => decrypt(ciphertext, getConversationKey(sk, pubkey)),
    },
  }
}

describe('payload d\'oro NIP-17 (condiviso con Android)', () => {
  const wrap = golden.wrap as Event

  it('il destinatario ottiene esattamente il risultato atteso', async () => {
    const m = await unwrapGiftWrapNip07(wrap, signerDi(golden.destinatario.sec))
    expect(m.kind).toBe(golden.atteso.kind)
    expect(m.content).toBe(golden.atteso.content)
    expect(m.senderPubkey).toBe(golden.atteso.senderPubkey)
    expect(m.recipientPubkey).toBe(golden.atteso.recipientPubkey)
  })

  it('il contenuto sopravvive intatto a UTF-8, emoji ed escape', () => {
    // I punti dove due implementazioni divergono per davvero: byte multipli,
    // coppie surrogate e i caratteri che il JSON deve sfuggire.
    expect(golden.atteso.content).toContain('àccenti')
    expect(golden.atteso.content).toContain('😀')
    expect(golden.atteso.content).toContain('"virgolette"')
    expect(golden.atteso.content).toContain('\\')
  })

  it('l\'involucro non rivela il mittente', () => {
    expect(wrap.kind).toBe(1059)
    expect(wrap.pubkey).not.toBe(golden.mittente.pub)
    expect(wrap.tags.find((t) => t[0] === 'p')?.[1]).toBe(golden.destinatario.pub)
  })

  it('un terzo non lo apre', async () => {
    await expect(unwrapGiftWrapNip07(wrap, signerDi('33'.repeat(32)))).rejects.toThrow()
  })
})
