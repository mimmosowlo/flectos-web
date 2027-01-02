import { useLocaleStore } from '../../../store/localeStore'
// Roundtrip della cifratura media E2EE (kind:15): cifra → "upload" → decifra.
// Gira in Node ≥ 20 (WebCrypto globale). fetch è mockato con il ciphertext.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { encryptFileForUpload, decryptMediaToObjectUrl, getCachedDecryptedMediaUrl } from '../mediaCrypto'

// Intercetta i blob passati a createObjectURL (Node ha già l'API: la wrappiamo
// sempre, così il test legge il blob decifrato indipendentemente dal runtime).
const objectUrls: Blob[] = []
const _origCreate = typeof URL.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null
URL.createObjectURL = ((blob: Blob) => {
  objectUrls.push(blob)
  return _origCreate ? _origCreate(blob) : `blob:test-${objectUrls.length - 1}`
}) as typeof URL.createObjectURL

afterEach(() => vi.restoreAllMocks())

describe('media E2EE (NIP-17 kind:15)', () => {
  it('cifra e decifra con integrità verificata', async () => {
    const original = new Uint8Array([1, 2, 3, 42, 255, 0, 7])
    const file = new File([original], 'foto.jpg', { type: 'image/jpeg' })

    const { encryptedFile, meta } = await encryptFileForUpload(file)

    // Il ciphertext non contiene il plaintext e non espone nome/tipo originali
    const ct = new Uint8Array(await encryptedFile.arrayBuffer())
    expect(encryptedFile.name).toBe('file.bin')
    expect(encryptedFile.type).toBe('application/octet-stream')
    expect(ct.length).toBeGreaterThan(original.length) // + GCM tag
    expect(meta.fileType).toBe('image/jpeg')
    expect(meta.decryptionKey).toMatch(/^[0-9a-f]{64}$/)
    expect(meta.decryptionNonce).toMatch(/^[0-9a-f]{24}$/)
    expect(meta.hash).toMatch(/^[0-9a-f]{64}$/)

    // "Download" mockato del ciphertext
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct.slice().buffer, { status: 200 })))

    const blobUrl = await decryptMediaToObjectUrl(
      'https://example.com/file.bin', meta.decryptionKey, meta.decryptionNonce, meta.hash, meta.fileType
    )
    expect(blobUrl).toMatch(/^blob:/)
    const decrypted = new Uint8Array(await objectUrls[objectUrls.length - 1].arrayBuffer())
    expect([...decrypted]).toEqual([...original])
  })

  it('rifiuta un file sostituito (hash "x" non corrispondente)', async () => {
    const file = new File([new Uint8Array([9, 9, 9])], 'a.bin', { type: 'application/pdf' })
    const { meta } = await encryptFileForUpload(file)
    // Il server risponde con contenuto DIVERSO da quello caricato
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([6, 6, 6]).buffer, { status: 200 })))
    await expect(
      decryptMediaToObjectUrl('https://example.com/tampered.bin', meta.decryptionKey, meta.decryptionNonce, meta.hash, meta.fileType)
    ).rejects.toThrow(/Integrità/)
  })

  it('uses BUD-03 fallback mirror when primary fails and rejects tampered mirrors', async () => {
    const original = new Uint8Array([10, 20, 30, 40, 50])
    const file = new File([original], 'mirror.png', { type: 'image/png' })
    const { encryptedFile, meta } = await encryptFileForUpload(file)
    const ct = new Uint8Array(await encryptedFile.arrayBuffer())

    const fetchMock = vi.fn(async (target: string | URL | Request) => {
      const u = String(target)
      if (u.startsWith('https://primary.example/')) return new Response('missing', { status: 404 })
      if (u.startsWith('https://tampered.example/')) return new Response(new Uint8Array([0, 1, 2]).buffer, { status: 200 })
      if (u.startsWith('https://good-mirror.example/')) return new Response(ct.slice().buffer, { status: 200 })
      return new Response('nope', { status: 500 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const blobUrl = await decryptMediaToObjectUrl(
      `https://primary.example/${meta.hash}`,
      meta.decryptionKey,
      meta.decryptionNonce,
      meta.hash,
      meta.fileType,
      [`https://tampered.example/${meta.hash}`, `https://good-mirror.example/${meta.hash}`],
    )
    expect(blobUrl).toMatch(/^blob:/)
    const decrypted = new Uint8Array(await objectUrls[objectUrls.length - 1].arrayBuffer())
    expect([...decrypted]).toEqual([...original])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

// FL-21 (audit 2026-09-21): la cache degli object URL era chiavata sul SOLO url,
// quindi una cache hit restituiva il contenuto decifrato senza guardare chiave,
// nonce, hash e mime del messaggio. Con la chiave completa, parametri diversi
// sono una entry diversa: il fallimento di decifratura non sparisce dietro una
// hit, e la sidebar non può mostrare la thumbnail di un altro media.
describe('cache media, chiave completa (FL-21)', () => {
  const URL_MEDIA = 'https://example.com/cache-probe.bin'

  async function prepara(): Promise<{ ct: ArrayBuffer; meta: { decryptionKey: string; decryptionNonce: string; hash: string; fileType: string } }> {
    const file = new File([new Uint8Array([4, 5, 6])], 'x.bin', { type: 'image/png' })
    const { encryptedFile, meta } = await encryptFileForUpload(file)
    return { ct: await encryptedFile.arrayBuffer(), meta }
  }

  it('stesso url ma chiave diversa: NON restituisce il contenuto in cache, e fallisce', async () => {
    const { ct, meta } = await prepara()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct.slice(0), { status: 200 })))

    // Prima decifratura: riempie la cache con la chiave giusta.
    const primo = await decryptMediaToObjectUrl(URL_MEDIA, meta.decryptionKey, meta.decryptionNonce, meta.hash, meta.fileType)
    expect(primo).toMatch(/^blob:/)

    // Stesso url, chiave sbagliata: pre-fix si otteneva `primo` senza decifrare.
    const chiaveSbagliata = 'f'.repeat(64)
    await expect(
      decryptMediaToObjectUrl(URL_MEDIA, chiaveSbagliata, meta.decryptionNonce, meta.hash, meta.fileType)
    ).rejects.toThrow()
  })

  it('la thumbnail in sidebar si trova solo con TUTTI i parametri giusti', async () => {
    const { ct, meta } = await prepara()
    const urlThumb = 'https://example.com/thumb-probe.bin'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct.slice(0), { status: 200 })))
    await decryptMediaToObjectUrl(urlThumb, meta.decryptionKey, meta.decryptionNonce, meta.hash, meta.fileType)

    expect(getCachedDecryptedMediaUrl(urlThumb, meta.decryptionKey, meta.decryptionNonce, meta.hash, meta.fileType)).toMatch(/^blob:/)
    // Chiave sbagliata → nessuna thumbnail (pre-fix: la restituiva).
    expect(getCachedDecryptedMediaUrl(urlThumb, 'a'.repeat(64), meta.decryptionNonce, meta.hash, meta.fileType)).toBeNull()
    // Mime diverso → entry diversa.
    expect(getCachedDecryptedMediaUrl(urlThumb, meta.decryptionKey, meta.decryptionNonce, meta.hash, 'application/pdf')).toBeNull()
  })
})

// Error-message assertions below intentionally exercise the Italian catalogue.
beforeEach(() => useLocaleStore.setState({ locale: 'it' }))
