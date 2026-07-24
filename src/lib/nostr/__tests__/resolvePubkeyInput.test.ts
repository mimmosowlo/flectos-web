// resolvePubkeyInput: resolver unificato del destinatario (npub / hex / NIP-05),
// usato da chat, gruppi e ora dalla condivisione Drive. Il ramo NIP-05 fa una
// fetch a /.well-known/nostr.json → mockata qui.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { nip19 } from 'nostr-tools'
import { resolvePubkeyInput } from '../nip05'

const HEX = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d'
const NPUB = nip19.npubEncode(HEX)

afterEach(() => vi.unstubAllGlobals())

describe('resolvePubkeyInput', () => {
  it('npub → pubkey hex', async () => {
    expect(await resolvePubkeyInput(NPUB)).toEqual({ ok: true, pubkey: HEX })
  })

  it('pubkey hex (anche uppercase) → lowercase', async () => {
    expect(await resolvePubkeyInput(HEX.toUpperCase())).toEqual({ ok: true, pubkey: HEX })
  })

  it('input vuoto o malformato → invalid', async () => {
    expect((await resolvePubkeyInput('')).ok).toBe(false)
    expect(await resolvePubkeyInput('npub1nope')).toEqual({ ok: false, reason: 'invalid' })
    expect(await resolvePubkeyInput('boh')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('NIP-05 risolto via /.well-known/nostr.json', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://example.com/.well-known/nostr.json?name=alice')
      return { ok: true, text: async () => JSON.stringify({ names: { alice: HEX } }) } as Response
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await resolvePubkeyInput('alice@example.com')).toEqual({ ok: true, pubkey: HEX })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('NIP-05 non risolto → nip05_not_found', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 }) as Response))
    expect(await resolvePubkeyInput('ghost@example.com')).toEqual({ ok: false, reason: 'nip05_not_found' })
  })
})
