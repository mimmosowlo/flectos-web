import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DecryptedMessage } from '../../../types/nostr'

vi.mock('../../nostr/nip17', () => ({
  createGiftWrapsAny: vi.fn(async () => ({
    toRecipient: { id: 'wrap-dest' },
    toSelf: { id: 'wrap-self' },
    rumorId: 'rumor-nuovo',
  })),
}))

import { ritrasmetti, daRitrasmettere, fileMetaDi, _resetInVolo } from '../ritrasmissione'
import { createGiftWrapsAny } from '../../nostr/nip17'

const fallito: DecryptedMessage = {
  id: 'vecchio', conversationId: 'alice', senderPubkey: 'me', content: 'ciao',
  createdAt: 100, isOwn: true, sendState: 'failed',
}
const ctx = (publish: () => Promise<void>) => ({ publicKey: 'me', loginMethod: 'nsec' as const, publishDmPair: publish })

beforeEach(() => { _resetInVolo(); vi.mocked(createGiftWrapsAny).mockClear() })

describe('ritrasmetti', () => {
  it('ripubblica e restituisce la copia inviata al posto di quella fallita', async () => {
    const publish = vi.fn(async () => {})
    const nuovo = await ritrasmetti(fallito, ctx(publish))
    expect(publish).toHaveBeenCalledWith({ id: 'wrap-dest' }, { id: 'wrap-self' }, 'alice')
    expect(nuovo).toMatchObject({ id: 'wrap-self', rumorId: 'rumor-nuovo', content: 'ciao', sendState: undefined })
  })

  it('due ritrasmissioni in parallelo dello stesso messaggio ne fanno partire UNA sola', async () => {
    let sblocca!: () => void
    const publish = vi.fn(() => new Promise<void>((r) => { sblocca = r }))
    const prima = ritrasmetti(fallito, ctx(publish))
    const seconda = await ritrasmetti(fallito, ctx(publish))
    expect(seconda).toBeNull()
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1))
    sblocca()
    expect(await prima).not.toBeNull()
    expect(createGiftWrapsAny).toHaveBeenCalledTimes(1)
  })

  it('se fallisce di nuovo rilancia, e il messaggio si puo\' riprovare dopo', async () => {
    await expect(ritrasmetti(fallito, ctx(async () => { throw new Error('nessun relay') }))).rejects.toThrow('nessun relay')
    expect(await ritrasmetti(fallito, ctx(async () => {}))).not.toBeNull()
  })

  it('ritrasmette correttamente un messaggio di posizione fallito (geo: URI)', async () => {
    const loc: DecryptedMessage = {
      ...fallito,
      id: 'loc-failed',
      content: 'Piazza Navona\ngeo:41.8992,12.4731',
    }
    expect(daRitrasmettere(loc, 1000)).toBe(true)
    const publish = vi.fn(async () => {})
    const nuovo = await ritrasmetti(loc, ctx(publish))
    expect(publish).toHaveBeenCalledWith({ id: 'wrap-dest' }, { id: 'wrap-self' }, 'alice')
    expect(nuovo).toMatchObject({
      id: 'wrap-self',
      rumorId: 'rumor-nuovo',
      content: 'Piazza Navona\ngeo:41.8992,12.4731',
      sendState: undefined,
    })
  })
})

describe('scadenza NIP-40 della ritrasmissione', () => {
  const effimero = { ...fallito, id: 'eff', expiresAt: 50 }
  it('il reinvio automatico (nessuna chiave) tiene la scadenza originale', async () => {
    await ritrasmetti(effimero, ctx(async () => {}))
    expect(vi.mocked(createGiftWrapsAny).mock.lastCall?.[6]).toBe(50)
  })
  it('"Riprova" con il timer spento (chiave presente, undefined) non riusa la scadenza vecchia', async () => {
    await ritrasmetti(effimero, { ...ctx(async () => {}), expiresAt: undefined })
    expect(vi.mocked(createGiftWrapsAny).mock.lastCall?.[6]).toBeUndefined()
  })
})

describe('daRitrasmettere', () => {
  it('solo i propri messaggi falliti, non quelli effimeri gia\' scaduti', () => {
    expect(daRitrasmettere(fallito, 1000)).toBe(true)
    expect(daRitrasmettere({ ...fallito, sendState: undefined }, 1000)).toBe(false)
    expect(daRitrasmettere({ ...fallito, isOwn: false }, 1000)).toBe(false)
    expect(daRitrasmettere({ ...fallito, expiresAt: 999 }, 1000)).toBe(false)
    expect(daRitrasmettere({ ...fallito, expiresAt: 1001 }, 1000)).toBe(true)
  })
})

describe('fileMetaDi', () => {
  it('ricostruisce i metadati del file solo se ci sono tutti', () => {
    expect(fileMetaDi(fallito)).toBeUndefined()
    expect(fileMetaDi({ ...fallito, mediaUrl: 'u', mediaKey: 'k', mediaNonce: 'n', mediaHash: 'h', mediaMime: 'image/png' }))
      .toEqual({ fileType: 'image/png', encryptionAlgorithm: 'aes-gcm', decryptionKey: 'k', decryptionNonce: 'n', hash: 'h' })
  })
})
