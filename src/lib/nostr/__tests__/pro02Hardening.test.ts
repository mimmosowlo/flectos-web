import { describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey } from 'nostr-tools'
import { encrypt, getConversationKey } from 'nostr-tools/nip44'

const mocks = vi.hoisted(() => ({
  nip44Decrypt: vi.fn(),
  getFreshNip46Signer: vi.fn(),
}))

vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    nip44Decrypt: mocks.nip44Decrypt,
    nip44Encrypt: vi.fn(),
    signEvent: vi.fn(),
  }),
}))

vi.mock('../remoteSigner', () => ({
  getFreshNip46Signer: mocks.getFreshNip46Signer,
  getSigner: vi.fn(),
  isRemoteLogin: (m: string) => m === 'nip07' || m === 'nip46',
}))

import { unwrapGiftWrap } from '../nip17'
import { createGroupGiftWraps } from '../nip17Group'

describe('PRO-02 — NIP-59/17/46 hardening', () => {
  it('rejects signed rumor inside kind:13 seal and computes rumorId when omitted', async () => {
    const senderSk = generateSecretKey()
    const senderPk = getPublicKey(senderSk)
    const recipientSk = generateSecretKey()
    const recipientPk = getPublicKey(recipientSk)
    const ephemSk = generateSecretKey()
    const now = Math.floor(Date.now() / 1000)

    const wrapRumor = (rumor: Record<string, unknown>) => {
      const convKey = getConversationKey(senderSk, recipientPk)
      const seal = finalizeEvent(
        {
          kind: 13,
          created_at: now,
          tags: [],
          content: encrypt(JSON.stringify(rumor), convKey),
        },
        senderSk,
      )
      const ephemKey = getConversationKey(ephemSk, recipientPk)
      const wrap = finalizeEvent(
        {
          kind: 1059,
          created_at: now,
          tags: [['p', recipientPk]],
          content: encrypt(JSON.stringify(seal), ephemKey),
        },
        ephemSk,
      )
      return { wrap, convKey, ephemKey }
    }

    mocks.nip44Decrypt.mockImplementation(async (ct: string, pk: string) => {
      const key = getConversationKey(recipientSk, pk)
      return (await import('nostr-tools/nip44')).decrypt(ct, key)
    })

    const signedRumor = {
      kind: 14,
      pubkey: senderPk,
      created_at: now,
      tags: [['p', recipientPk]],
      content: 'signed',
      sig: 'a'.repeat(128),
    }
    await expect(unwrapGiftWrap(wrapRumor(signedRumor).wrap,)).rejects.toThrow('Rumor must not be signed')

    const noIdRumor = {
      kind: 14,
      pubkey: senderPk,
      created_at: now,
      tags: [
        ['e', '1'.repeat(64), '', 'root'],
        ['e', '2'.repeat(64), '', 'reply'],
        ['p', recipientPk],
      ],
      content: 'hello without id',
    }
    const unwrapped = await unwrapGiftWrap(wrapRumor(noIdRumor).wrap)
    expect(unwrapped.rumorId).toBe(getEventHash(noIdRumor))
    expect(unwrapped.replyToId).toBe('2'.repeat(64))
  })

  it('signs NIP-46 group gift wraps sequentially via getFreshNip46Signer', async () => {
    const order: string[] = []
    let active = 0
    let maxActive = 0
    mocks.getFreshNip46Signer.mockImplementation(async () => ({
      nip44: {
        encrypt: async (pk: string, pt: string) => {
          active++
          maxActive = Math.max(maxActive, active)
          order.push(`enc:${pk.slice(0, 4)}`)
          await new Promise((r) => setTimeout(r, 10))
          active--
          return `ct:${pt.length}`
        },
      },
      signEvent: async (ev: { kind: number; created_at: number; tags: string[][]; content: string }) => {
        const sk = generateSecretKey()
        return finalizeEvent(ev, sk)
      },
    }))

    const p1 = getPublicKey(generateSecretKey())
    const p2 = getPublicKey(generateSecretKey())
    const p3 = getPublicKey(generateSecretKey())
    const { wraps } = await createGroupGiftWraps('hi', 'grp', [p1, p2, p3], p1, 'nip46')
    expect(wraps).toHaveLength(3)
    expect(maxActive).toBe(1)
    expect(mocks.getFreshNip46Signer).toHaveBeenCalledTimes(3)
  })
})
