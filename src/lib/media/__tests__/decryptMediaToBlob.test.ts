// decryptMediaToBlob: scarica il ciphertext, verifica l'hash e decifra in un Blob.
// È il percorso usato dal download/anteprima degli allegati chat nel Drive: prima
// passava da un object URL + fetch(blob:) → bloccato da connect-src, l'anteprima
// falliva. Qui verifichiamo decifratura corretta e controllo d'integrità.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { decryptMediaToBlob, safeBlobMime } from '../mediaCrypto'

const KEY = new Uint8Array(32).fill(7)
const NONCE = new Uint8Array(12).fill(9)
const KEY_HEX = bytesToHex(KEY)
const NONCE_HEX = bytesToHex(NONCE)

// Copia in un ArrayBuffer "vero" (non SharedArrayBuffer): le API WebCrypto vogliono
// BufferSource<ArrayBuffer> nelle tipizzazioni recenti, un Uint8Array<ArrayBufferLike>
// non è assegnabile.
function ab(u: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u.length)
  copy.set(u)
  return copy.buffer as ArrayBuffer
}

async function makeCiphertext(plain: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ab(KEY), 'AES-GCM', false, ['encrypt'])
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ab(NONCE) }, key, ab(plain))
  return new Uint8Array(ct)
}
function stubFetch(ct: Uint8Array) {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength),
  } as Response)))
}

afterEach(() => vi.unstubAllGlobals())

describe('decryptMediaToBlob', () => {
  it('decifra il ciphertext nel Blob originale col MIME dato', async () => {
    const plain = new TextEncoder().encode('%PDF-1.7 contenuto di prova')
    const ct = await makeCiphertext(plain)
    stubFetch(ct)
    const blob = await decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, bytesToHex(sha256(ct)), 'application/pdf')
    expect(blob.type).toBe('application/pdf')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(plain)
  })

  it('lancia se lo SHA-256 del ciphertext non combacia (integrità)', async () => {
    const ct = await makeCiphertext(new TextEncoder().encode('x'))
    stubFetch(ct)
    await expect(
      decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, 'a'.repeat(64), 'application/pdf'),
    ).rejects.toThrow(/integrità/i)
  })

  it('lancia se il download fallisce', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 } as Response)))
    await expect(
      decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, '', 'application/pdf'),
    ).rejects.toThrow()
  })

  // Difesa XSS #2: il MIME dichiarato dal mittente non deve mai produrre un Blob
  // di tipo documento-attivo (svg/html/xml) — verrebbe eseguito se aperto.
  it('un MIME image/svg+xml dichiarato viene neutralizzato a octet-stream', async () => {
    const plain = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const ct = await makeCiphertext(plain)
    stubFetch(ct)
    const blob = await decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, bytesToHex(sha256(ct)), 'image/svg+xml')
    expect(blob.type).toBe('application/octet-stream')
  })

  it('un MIME text/html dichiarato viene neutralizzato a octet-stream', async () => {
    const ct = await makeCiphertext(new TextEncoder().encode('<html><body>x</body></html>'))
    stubFetch(ct)
    const blob = await decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, bytesToHex(sha256(ct)), 'text/html')
    expect(blob.type).toBe('application/octet-stream')
  })

  it('sniff anti-markup: image/png dichiarato ma corpo <svg> → octet-stream', async () => {
    const plain = new TextEncoder().encode('  <svg onload="alert(1)"></svg>')
    const ct = await makeCiphertext(plain)
    stubFetch(ct)
    const blob = await decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, bytesToHex(sha256(ct)), 'image/png')
    expect(blob.type).toBe('application/octet-stream')
  })

  it('un raster legittimo conserva il suo MIME', async () => {
    // Header PNG (\x89PNG…): non è markup, resta image/png.
    const plain = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    const ct = await makeCiphertext(plain)
    stubFetch(ct)
    const blob = await decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, bytesToHex(sha256(ct)), 'image/png')
    expect(blob.type).toBe('image/png')
  })
})

describe('safeBlobMime', () => {
  it('immagini: solo raster nell\'allowlist, il resto è octet-stream', () => {
    expect(safeBlobMime('image/png')).toBe('image/png')
    expect(safeBlobMime('image/jpeg')).toBe('image/jpeg')
    expect(safeBlobMime('image/webp')).toBe('image/webp')
    expect(safeBlobMime('image/svg+xml')).toBe('application/octet-stream')
    expect(safeBlobMime('image/svg+xml; charset=utf-8')).toBe('application/octet-stream')
  })

  it('tipi documento-attivo → octet-stream', () => {
    expect(safeBlobMime('text/html')).toBe('application/octet-stream')
    expect(safeBlobMime('application/xhtml+xml')).toBe('application/octet-stream')
    expect(safeBlobMime('application/xml')).toBe('application/octet-stream')
    expect(safeBlobMime('text/xml')).toBe('application/octet-stream')
    expect(safeBlobMime('application/javascript')).toBe('application/octet-stream')
  })

  it('audio/video noti conservati, sconosciuti no', () => {
    expect(safeBlobMime('audio/mpeg')).toBe('audio/mpeg')
    expect(safeBlobMime('video/mp4')).toBe('video/mp4')
    expect(safeBlobMime('audio/x-evil')).toBe('application/octet-stream')
  })

  it('pochi non-media innocui restano, il resto è octet-stream', () => {
    expect(safeBlobMime('application/pdf')).toBe('application/pdf')
    expect(safeBlobMime('text/plain')).toBe('text/plain')
    expect(safeBlobMime('application/zip')).toBe('application/octet-stream')
    expect(safeBlobMime('')).toBe('application/octet-stream')
    expect(safeBlobMime('garbage')).toBe('application/octet-stream')
  })
})
