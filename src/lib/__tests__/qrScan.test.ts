// Catena di tentativi per le foto scelte dalla galleria. Il guasto visto su
// Chrome Android: foto da 12 MP di uno schermo, il lettore nativo non trova
// nulla a piena risoluzione e prima ci si fermava li'.

import { describe, expect, it, vi } from 'vitest'
import { decodeQrPhoto, type FotoDeps, type QrDecoder } from '../qrScan'

const img = { tag: 'originale' } as unknown as HTMLImageElement
const ridotta = { tag: 'ridotta' } as unknown as HTMLCanvasElement

function deps(native: QrDecoder | null, jsqr: QrDecoder): FotoDeps & { jsqrLoaded: () => boolean } {
  let caricato = false
  return {
    native: async () => native,
    jsqr: async () => { caricato = true; return jsqr },
    rimpicciolisci: () => ridotta,
    jsqrLoaded: () => caricato,
  }
}

describe('decodeQrPhoto', () => {
  it('nativo sull\'originale: basta quello, jsQR non viene caricato', async () => {
    const d = deps(async (s) => (s === img ? 'nostr:npub1a' : null), async () => 'no')
    expect(await decodeQrPhoto(img, d)).toBe('nostr:npub1a')
    expect(d.jsqrLoaded()).toBe(false)
  })

  it('nativo fallisce sull\'originale ma legge la copia ridotta (il caso della foto 12 MP)', async () => {
    const native = vi.fn(async (s: unknown) => (s === ridotta ? 'nostr:npub1b' : null))
    const d = deps(native, async () => 'no')
    expect(await decodeQrPhoto(img, d)).toBe('nostr:npub1b')
    expect(native.mock.calls.map((c) => c[0])).toEqual([img, ridotta])
  })

  it('nativo cieco o che rifiuta l\'immagine: si passa a jsQR', async () => {
    const d = deps(async () => { throw new Error('image too large') }, async (s) => (s === img ? 'nostr:npub1c' : null))
    expect(await decodeQrPhoto(img, d)).toBe('nostr:npub1c')
  })

  it('senza lettore nativo (iOS, Firefox): solo jsQR', async () => {
    const d = deps(null, async () => 'nostr:npub1d')
    expect(await decodeQrPhoto(img, d)).toBe('nostr:npub1d')
  })

  it('nessuno legge nulla: null, non eccezione', async () => {
    const d = deps(async () => null, async () => null)
    expect(await decodeQrPhoto(img, d)).toBeNull()
  })
})
