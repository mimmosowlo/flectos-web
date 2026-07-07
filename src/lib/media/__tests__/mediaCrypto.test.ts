// Roundtrip della cifratura media E2EE (kind:15): cifra → "upload" → decifra.
// Gira in Node ≥ 20 (WebCrypto globale). fetch è mockato con il ciphertext.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { encryptFileForUpload, decryptMediaToObjectUrl } from '../mediaCrypto'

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
})
