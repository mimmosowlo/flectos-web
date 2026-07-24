// decryptMediaToBlob: scarica il ciphertext, verifica l'hash e decifra in un Blob.
// È il percorso usato dal download/anteprima degli allegati chat nel Drive: prima
// passava da un object URL + fetch(blob:) → bloccato da connect-src, l'anteprima
// falliva. Qui verifichiamo decifratura corretta e controllo d'integrità.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { decryptMediaToBlob } from '../mediaCrypto'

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
})
