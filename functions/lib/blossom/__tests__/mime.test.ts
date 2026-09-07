// L'allowlist server DEVE restare identica a quella del client
// (src/lib/media/mediaCrypto.ts). Se divergono, un tipo passa da una parte e
// non dall'altra e la difesa si buca in silenzio: la parità è testata qui
// importando entrambe le implementazioni e confrontandole sugli stessi input.

import { describe, it, expect } from 'vitest'
import { safeBlobMime, hardenBlobHeaders, OCTET } from '../mime'
import { safeBlobMime as clientSafeBlobMime } from '../../../../src/lib/media/mediaCrypto'

const HASH = 'a'.repeat(64)

describe('safeBlobMime (server)', () => {
  it('lascia passare i raster', () => {
    expect(safeBlobMime('image/png')).toBe('image/png')
    expect(safeBlobMime('image/jpeg')).toBe('image/jpeg')
    expect(safeBlobMime('image/webp')).toBe('image/webp')
    expect(safeBlobMime('image/gif')).toBe('image/gif')
  })

  it('declassa i tipi documento-attivo — il cuore di F-02', () => {
    expect(safeBlobMime('text/html')).toBe(OCTET)
    expect(safeBlobMime('text/javascript')).toBe(OCTET)
    expect(safeBlobMime('application/javascript')).toBe(OCTET)
    expect(safeBlobMime('image/svg+xml')).toBe(OCTET)
    expect(safeBlobMime('application/xhtml+xml')).toBe(OCTET)
    expect(safeBlobMime('application/xml')).toBe(OCTET)
  })

  it('ignora i parametri e la maiuscola/minuscola', () => {
    expect(safeBlobMime('TEXT/HTML; charset=utf-8')).toBe(OCTET)
    expect(safeBlobMime('image/svg+xml; charset=utf-8')).toBe(OCTET)
    expect(safeBlobMime('IMAGE/PNG')).toBe('image/png')
  })

  it('regge input assente o malformato', () => {
    expect(safeBlobMime(null)).toBe(OCTET)
    expect(safeBlobMime(undefined)).toBe(OCTET)
    expect(safeBlobMime('')).toBe(OCTET)
    expect(safeBlobMime('non-un-mime')).toBe(OCTET)
  })

  it('consente audio, video e i due non-media innocui', () => {
    expect(safeBlobMime('audio/mpeg')).toBe('audio/mpeg')
    expect(safeBlobMime('video/mp4')).toBe('video/mp4')
    expect(safeBlobMime('application/pdf')).toBe('application/pdf')
    expect(safeBlobMime('text/plain')).toBe('text/plain')
  })

  it('è in parità con l\'allowlist del client', () => {
    const casi = [
      'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp',
      'image/svg+xml', 'image/tiff', 'text/html', 'text/plain', 'text/javascript',
      'application/javascript', 'application/pdf', 'application/xml', 'application/xhtml+xml',
      'audio/mpeg', 'audio/ogg', 'audio/x-wav', 'audio/midi',
      'video/mp4', 'video/webm', 'video/x-msvideo',
      'IMAGE/PNG', 'text/html; charset=utf-8', '', 'boh',
    ]
    for (const c of casi) {
      expect(safeBlobMime(c), `divergenza su "${c}"`).toBe(clientSafeBlobMime(c))
    }
  })
})

describe('hardenBlobHeaders', () => {
  it('riscrive il Content-Type ostile già memorizzato in R2', () => {
    const h = new Headers({ 'Content-Type': 'text/html' })
    hardenBlobHeaders(h, HASH)
    expect(h.get('Content-Type')).toBe(OCTET)
  })

  it('forza il download invece del rendering top-level', () => {
    const h = new Headers({ 'Content-Type': 'image/png' })
    hardenBlobHeaders(h, HASH)
    expect(h.get('Content-Disposition')).toBe(`attachment; filename="${HASH}.bin"`)
    // il tipo lecito sopravvive: le immagini restano immagini per <img>
    expect(h.get('Content-Type')).toBe('image/png')
  })

  it('mette un Content-Type anche quando R2 non ne ha memorizzato nessuno', () => {
    const h = new Headers()
    hardenBlobHeaders(h, HASH)
    expect(h.get('Content-Type')).toBe(OCTET)
  })
})
