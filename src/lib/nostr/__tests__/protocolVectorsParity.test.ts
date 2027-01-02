import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { decrypt, getConversationKey } from 'nostr-tools/nip44'
import type { Event } from 'nostr-tools'

const EXPECTED_FIXTURE_SHA256 = '551319aadfa13cd5875c7ff9ed17eb998939d478461cb86efad4fde550583c3b'

const fixtureUrl = new URL('./fixtures/protocol-vectors-v1.json', import.meta.url)
const rawFixture = readFileSync(fixtureUrl, 'utf8')
const fixture = JSON.parse(rawFixture) as {
  keys: { senderSec: string; senderPub: string; recipientSec: string; recipientPub: string }
  nip44: {
    standard: { plaintext: string; ciphertext: string }
    extended65536: { length: number; fillChar: string; ciphertext: string }
  }
  nip17: {
    valid: { wrap: Event; expectedRumorId: string; expectedContent: string; expectedSenderPubkey: string; expectedReplyToId: string }
    invalidSignedRumor: { wrap: Event }
    invalidWrongKindWrap: { wrap: Event }
    invalidNonEmptySealTags: { wrap: Event }
    invalidMismatchedPubkey: { wrap: Event }
  }
}

const hexToBytes = (h: string) => Uint8Array.from(h.match(/.{2}/g)!.map((b) => parseInt(b, 16)))

vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    nip44Decrypt: async (ct: string, pk: string) => {
      const conv = getConversationKey(hexToBytes(fixture.keys.recipientSec), pk)
      return decrypt(ct, conv)
    },
    nip44Encrypt: vi.fn(),
    signEvent: vi.fn(),
  }),
}))

import { unwrapGiftWrap } from '../nip17'

describe('TST-01a — shared Kotlin/TS protocol golden vectors', () => {
  it('matches the pinned SHA-256 fixture checksum', () => {
    const actual = createHash('sha256').update(rawFixture).digest('hex')
    expect(actual).toBe(EXPECTED_FIXTURE_SHA256)
  })

  it('decrypts NIP-44 v2 standard and extended 65536B vectors', () => {
    const conv = getConversationKey(hexToBytes(fixture.keys.recipientSec), fixture.keys.senderPub)
    expect(decrypt(fixture.nip44.standard.ciphertext, conv)).toBe(fixture.nip44.standard.plaintext)
    expect(decrypt(fixture.nip44.extended65536.ciphertext, conv)).toBe(
      fixture.nip44.extended65536.fillChar.repeat(fixture.nip44.extended65536.length),
    )
  })

  it('unwraps valid NIP-17 vector and rejects invalid NIP-59 vectors', async () => {
    const valid = await unwrapGiftWrap(fixture.nip17.valid.wrap)
    expect(valid.rumorId).toBe(fixture.nip17.valid.expectedRumorId)
    expect(valid.content).toBe(fixture.nip17.valid.expectedContent)
    expect(valid.senderPubkey).toBe(fixture.nip17.valid.expectedSenderPubkey)
    expect(valid.replyToId).toBe(fixture.nip17.valid.expectedReplyToId)

    await expect(unwrapGiftWrap(fixture.nip17.invalidSignedRumor.wrap)).rejects.toThrow()
    await expect(unwrapGiftWrap(fixture.nip17.invalidWrongKindWrap.wrap)).rejects.toThrow()
    await expect(unwrapGiftWrap(fixture.nip17.invalidNonEmptySealTags.wrap)).rejects.toThrow()
    await expect(unwrapGiftWrap(fixture.nip17.invalidMismatchedPubkey.wrap)).rejects.toThrow()
  })
})
