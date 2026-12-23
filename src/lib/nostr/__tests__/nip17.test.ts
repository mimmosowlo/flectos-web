// #17: clamp del created_at del rumor NIP-17. Il mittente lo sceglie liberamente;
// un valore nel futuro lo manderebbe in cima alla conversazione.
import { describe, it, expect } from 'vitest'
import { clampRumorCreatedAt, RUMOR_FUTURE_TOLERANCE_SEC } from '../nip17'

const NOW = 1_000_000

describe('clampRumorCreatedAt (#17)', () => {
  it('un timestamp passato o presente resta invariato', () => {
    expect(clampRumorCreatedAt(NOW, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(NOW - 3600, NOW)).toBe(NOW - 3600)
    expect(clampRumorCreatedAt(1, NOW)).toBe(1)
  })

  it('entro la tolleranza di clock resta invariato', () => {
    expect(clampRumorCreatedAt(NOW + RUMOR_FUTURE_TOLERANCE_SEC, NOW)).toBe(NOW + RUMOR_FUTURE_TOLERANCE_SEC)
  })

  it('oltre la tolleranza nel futuro → riportato a ora', () => {
    expect(clampRumorCreatedAt(NOW + RUMOR_FUTURE_TOLERANCE_SEC + 1, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(NOW + 10 * 365 * 24 * 3600, NOW)).toBe(NOW) // +10 anni
  })

  it('valori non validi (NaN, negativi, zero) → ora', () => {
    expect(clampRumorCreatedAt(NaN, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(-5, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(0, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(Infinity, NOW)).toBe(NOW)
  })
})

import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools'
import { encrypt, decrypt, getConversationKey } from 'nostr-tools/nip44'
import { createGiftWrapsNip07, unwrapGiftWrapNip07 } from '../nip17'
import type { NostrSigner } from '../remoteSigner'

function localSigner(key: Uint8Array): NostrSigner {
  return {
    getPublicKey: async () => getPublicKey(key),
    signEvent: async event => finalizeEvent(event, key),
    nip44: {
      encrypt: async (pubkey, plaintext) => encrypt(plaintext, getConversationKey(key, pubkey)),
      decrypt: async (pubkey, ciphertext) => decrypt(ciphertext, getConversationKey(key, pubkey)),
    },
  }
}

it('preserva il created_at esplicito del roster nel rumor destinatario e nella self-copy', async () => {
  const senderKey = generateSecretKey()
  const recipientKey = generateSecretKey()
  const sender = localSigner(senderKey)
  const recipient = localSigner(recipientKey)
  const timestamp = Math.floor(Date.now() / 1000) + 1
  const pair = await createGiftWrapsNip07('roster update', getPublicKey(senderKey), getPublicKey(recipientKey),
    sender, undefined, undefined, undefined, timestamp)
  expect((await unwrapGiftWrapNip07(pair.toRecipient, recipient)).createdAt).toBe(timestamp)
  expect((await unwrapGiftWrapNip07(pair.toSelf, sender)).createdAt).toBe(timestamp)
})
