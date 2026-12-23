// Crypto dei blob/manifest del Drive: se il roundtrip perde byte o accetta la
// chiave sbagliata, i file diventano illeggibili. Copre bytes/json roundtrip,
// chiave errata, manomissione, export/import chiave per-file.
import { describe, it, expect, beforeAll } from 'vitest'
import { encryptBytes, decryptBytes, encryptJson, decryptJson, generateFileKey, exportKeyB64, importKeyB64 } from '../blobCrypto'

let key: CryptoKey
let key2: CryptoKey
beforeAll(async () => {
  key = await generateFileKey()
  key2 = await generateFileKey()
})

describe('encrypt/decrypt bytes', () => {
  it('roundtrip senza perdita', async () => {
    const data = crypto.getRandomValues(new Uint8Array(1234))
    const back = await decryptBytes(await encryptBytes(data, key), key)
    expect(Buffer.from(back).equals(Buffer.from(data))).toBe(true)
  })
  it('chiave errata -> throw', async () => {
    const ct = await encryptBytes(new Uint8Array([1, 2, 3]), key)
    await expect(decryptBytes(ct, key2)).rejects.toThrow()
  })
  it('manomissione -> throw (AES-GCM autentica)', async () => {
    const ct = await encryptBytes(new Uint8Array([1, 2, 3, 4, 5]), key)
    ct[ct.length - 1] ^= 0xff
    await expect(decryptBytes(ct, key)).rejects.toThrow()
  })
  it('troppo corto -> throw', async () => {
    await expect(decryptBytes(new Uint8Array(5), key)).rejects.toThrow()
  })
})

describe('encrypt/decrypt json', () => {
  it('roundtrip oggetto', async () => {
    const obj = { a: 1, b: 'x', c: [1, 2, 3], d: { e: true } }
    expect(await decryptJson(await encryptJson(obj, key), key)).toEqual(obj)
  })
})

describe('chiavi per-file', () => {
  it('export/import raw base64 preserva la chiave', async () => {
    const k = await generateFileKey()
    const b64 = await exportKeyB64(k)
    const k2 = await importKeyB64(b64)
    // cifra con k, decifra con k2 re-importata
    const data = new Uint8Array([9, 8, 7, 6])
    const back = await decryptBytes(await encryptBytes(data, k), k2)
    expect(Buffer.from(back).equals(Buffer.from(data))).toBe(true)
  })
})
