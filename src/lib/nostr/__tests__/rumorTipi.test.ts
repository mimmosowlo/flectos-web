// W-SEC-10 (audit 2026-12-05): content e tag del rumor arrivano da chiunque
// possa scriverci. Tipi sbagliati vanno rifiutati all'ingresso, non scoperti
// da chi li usa come testo.
import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { unwrapGiftWrapNip07 } from '../nip17'

const sk = generateSecretKey()
const pk = getPublicKey(sk)
const seal = finalizeEvent({ kind: 13, created_at: 1_700_000_000, tags: [], content: 'cifrato' }, sk)
const wrap = finalizeEvent(
  { kind: 1059, content: 'x', tags: [['p', pk]], created_at: 1_700_000_000 },
  generateSecretKey(),
)

function signerCon(rumor: unknown) {
  const risposte = [JSON.stringify(seal), JSON.stringify(rumor)]
  return { nip44: { decrypt: async () => risposte.shift()! } } as never
}
const rumor = (extra: Record<string, unknown>) => ({ kind: 14, pubkey: pk, created_at: 1_700_000_000, tags: [['p', pk]], content: 'ciao', ...extra })

describe('tipi del rumor', () => {
  it('un rumor corretto passa', async () => {
    expect((await unwrapGiftWrapNip07(wrap, signerCon(rumor({})))).content).toBe('ciao')
  })
  it('content non stringa: rifiutato', async () => {
    await expect(unwrapGiftWrapNip07(wrap, signerCon(rumor({ content: { html: '<b>' } })))).rejects.toThrow(/content/)
  })
  it('tag che non sono liste di stringhe: rifiutati', async () => {
    await expect(unwrapGiftWrapNip07(wrap, signerCon(rumor({ tags: [['p', 42]] })))).rejects.toThrow(/tags/)
    await expect(unwrapGiftWrapNip07(wrap, signerCon(rumor({ tags: 'p' })))).rejects.toThrow(/tags/)
  })
})
