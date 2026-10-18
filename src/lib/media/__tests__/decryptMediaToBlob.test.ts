import { useLocaleStore } from '../../../store/localeStore'
// decryptMediaToBlob: scarica il ciphertext, verifica l'hash e decifra in un Blob.
// È il percorso usato dal download/anteprima degli allegati chat nel Drive: prima
// passava da un object URL + fetch(blob:) → bloccato da connect-src, l'anteprima
// falliva. Qui verifichiamo decifratura corretta e controllo d'integrità.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
  // di tipo documento-attivo (svg/html/xml), verrebbe eseguito se aperto.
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


// FL-20 (audit 2026-09-21): «il controllo di integrità lo può saltare il
// mittente», perché gira solo `if (expectedHash)`. **La premessa non regge come
// scenaria di contraffazione**, e questi test lo dimostrano: il tag `x` è un
// controllo RIDONDANTE, e la barriera vera è l'AEAD. Un ciphertext sostituito
// dall'host non decifra — AES-GCM autentica — quindi il residuo è un DoS (il
// media non si apre), non contenuto scelto da un altro.
//
// Non sono test di un rimedio: **passano anche sul codice pre-fix**, perché il
// codice non è cambiato. Sono la ragione per cui il finding è stato chiuso come
// premessa corretta invece che con una patch che avrebbe rotto i client che non
// mettono il tag `x`.
describe('FL-20: senza il tag `x` l\'integrità la garantisce l\'AEAD', () => {
  it('un ciphertext con byte diversi NON decifra: l\'host non può forgiare il tag GCM', async () => {
    // L'host serve byte diversi da quelli attesi, senza la chiave: il tag GCM non
    // torna e la decifratura fallisce. È il caso realistico, ed è per questo che
    // il tag `x` non è la barriera contro la contraffazione.
    const ct = await makeCiphertext(new TextEncoder().encode('contenuto vero'))
    ct[0] ^= 0xff
    ct[1] ^= 0xff
    stubFetch(ct)

    await expect(
      decryptMediaToBlob('https://host-malevolo/x', KEY_HEX, NONCE_HEX, '', 'image/png'),
    ).rejects.toThrow()
  })

  it("RESIDUO DICHIARATO: se il MITTENTE riusa (chiave, nonce), il ciphertext sostituito decifra", async () => {
    // Il tag `x` coprirebbe esattamente questo caso, e la sua assenza lo lascia
    // aperto. Ma per sfruttarlo serve la CHIAVE — cioè essere il mittente, che il
    // contenuto può già sceglierlo liberamente. Un host che non ha la chiave non
    // può produrre un tag GCM valido: è il test qui sopra.
    //
    // Questo test esiste per NON nascondere il residuo: se un giorno il formato
    // passasse a un cifrario non autenticato, il test sopra smetterebbe di
    // proteggere e questo qui diventerebbe il caso generale.
    const altro = await makeCiphertext(new TextEncoder().encode('contenuto di un ALTRO messaggio'))
    stubFetch(altro)

    const blob = await decryptMediaToBlob('https://host-malevolo/x', KEY_HEX, NONCE_HEX, '', 'image/png')
    expect(new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()))).toBe('contenuto di un ALTRO messaggio')
  })

  it('un ciphertext corrotto di UN byte non decifra (nessun hash da confrontare)', async () => {
    const ct = await makeCiphertext(new TextEncoder().encode('contenuto vero'))
    ct[ct.length - 1] ^= 0x01
    stubFetch(ct)

    await expect(
      decryptMediaToBlob('https://host-malevolo/x', KEY_HEX, NONCE_HEX, '', 'image/png'),
    ).rejects.toThrow()
  })

  it('una chiave diversa non decifra: il ciphertext è legato alla chiave del rumor', async () => {
    const ct = await makeCiphertext(new TextEncoder().encode('contenuto vero'))
    stubFetch(ct)
    const altraChiave = bytesToHex(new Uint8Array(32).fill(8))

    await expect(
      decryptMediaToBlob('https://blossom/x', altraChiave, NONCE_HEX, '', 'image/png'),
    ).rejects.toThrow()
  })

  it('il controllo dell\'hash resta utile quando c\'è: fallisce PRIMA di decifrare', async () => {
    // È il valore vero del tag `x`: una diagnosi chiara e un rifiuto precoce. Non
    // è la barriera contro la contraffazione, ed è per questo che renderlo
    // obbligatorio sarebbe solo una rottura per i client che non lo mettono.
    const ct = await makeCiphertext(new TextEncoder().encode('x'))
    stubFetch(ct)
    await expect(
      decryptMediaToBlob('https://blossom/x', KEY_HEX, NONCE_HEX, 'b'.repeat(64), 'application/pdf'),
    ).rejects.toThrow(/integrità/i)
  })
})

// Error-message assertions below intentionally exercise the Italian catalogue.
beforeEach(() => useLocaleStore.setState({ locale: 'it' }))
