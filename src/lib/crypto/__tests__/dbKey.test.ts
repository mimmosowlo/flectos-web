// Il contratto dell'escrow della DB-key del Drive (FL-07).
//
// Questa è la parte che può rompersi IN SILENZIO, ed è il motivo per cui il test
// esiste. L'escrow NIP-78 pubblicato sui relay contiene la chiave del Drive
// cifrata verso sé: chi lo legge (ogni login, su ogni device, web e Android)
// adotta quella chiave e con quella decifra il manifest. Se il valore dentro
// l'escrow smettesse di coincidere con la chiave che il main thread usa per
// cifrare, non si vedrebbe un errore: si vedrebbero manifest illeggibili, cioè un
// Drive che "sparisce" — la stessa famiglia di guasti che la REGOLA DI
// CONVERGENZA in `driveDbKey.ts` esiste per prevenire.
//
// Il fix di FL-07 ha spostato la COSTRUZIONE del ciphertext dal main thread al
// worker. Questi test inseguono il giro completo: derivazione → hex → NIP-44
// verso sé → decifratura → stessa chiave, e in più che le due derivazioni (quella
// non estraibile per il main thread e quella estraibile per l'escrow) producano
// lo STESSO materiale.
import { describe, it, expect } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { getConversationKey, decrypt } from 'nostr-tools/nip44'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { deriveDbKeyAes, dbKeyEscrowCiphertext } from '../dbKey'

const SK = generateSecretKey()
const PK = getPublicKey(SK)

/** Prova che una chiave AES-GCM è proprio quella con cui si decifra `ct`. */
async function decifraCon(key: CryptoKey, iv: Uint8Array, ct: Uint8Array): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource,
  )
  return new Uint8Array(plain)
}

async function cifraCon(key: CryptoKey, plain: Uint8Array): Promise<{ iv: Uint8Array; ct: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain as BufferSource)
  return { iv, ct: new Uint8Array(ct) }
}

describe('derivazione della DB-key', () => {
  it('le due varianti (estraibile per l\'escrow, non estraibile per il main thread) danno la STESSA chiave', async () => {
    const perIlMain = await deriveDbKeyAes(SK, false)
    const perLEscrow = await deriveDbKeyAes(SK, true)

    // Se divergessero, l'escrow conterrebbe una chiave e il Drive ne userebbe
    // un'altra: il guasto peggiore possibile, perché silenzioso.
    const prova = crypto.getRandomValues(new Uint8Array(32))
    const { iv, ct } = await cifraCon(perLEscrow, prova)
    expect(Array.from(await decifraCon(perIlMain, iv, ct))).toEqual(Array.from(prova))
  })

  it('quella per il main thread non e\' esportabile', async () => {
    const perIlMain = await deriveDbKeyAes(SK, false)
    expect(perIlMain.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', perIlMain)).rejects.toThrow()
  })

  it('quella per l\'escrow e\' esportabile: e\' l\'unico modo di cifrarla', async () => {
    const perLEscrow = await deriveDbKeyAes(SK, true)
    expect(perLEscrow.extractable).toBe(true)
    const raw = await crypto.subtle.exportKey('raw', perLEscrow)
    expect(bytesToHex(new Uint8Array(raw))).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('escrow: il contenuto e\' la chiave del Drive, e nient\'altro', () => {
  it('decifrandolo si riottiene esattamente l\'hex della chiave derivata', async () => {
    const ct = await dbKeyEscrowCiphertext(SK, PK)

    const perLEscrow = await deriveDbKeyAes(SK, true)
    const atteso = bytesToHex(new Uint8Array(await crypto.subtle.exportKey('raw', perLEscrow)))

    const dentro = decrypt(ct, getConversationKey(SK, PK))
    expect(dentro).toBe(atteso)
    // La forma conta quanto il valore: web e Android leggono questo campo come
    // hex di 32 byte, e ri-importarlo è ciò che fa `importAesKey`.
    expect(dentro).toMatch(/^[0-9a-f]{64}$/)
    expect(hexToBytes(dentro).length).toBe(32)
  })

  it('ripubblicarlo produce un ciphertext DIVERSO con lo stesso contenuto', async () => {
    // NIP-44 usa un nonce e un padding casuali: due pubblicazioni dello stesso
    // valore non sono lo stesso blob. I test lo fissano perché è la ragione per
    // cui la convergenza può ripubblicare senza paura di collisioni, e perché un
    // confronto fra ciphertext non è MAI un confronto fra chiavi.
    const a = await dbKeyEscrowCiphertext(SK, PK)
    const b = await dbKeyEscrowCiphertext(SK, PK)
    expect(a).not.toBe(b)
    expect(decrypt(b, getConversationKey(SK, PK))).toBe(decrypt(a, getConversationKey(SK, PK)))
  })

  it('la chiave di un\'altra identita\' non lo decifra', async () => {
    const ct = await dbKeyEscrowCiphertext(SK, PK)
    const altra = generateSecretKey()
    // NIP-44 verso sé: chi non ha quella privkey non ottiene niente.
    expect(() => decrypt(ct, getConversationKey(altra, PK))).toThrow()
  })

  it('la stessa privkey produce sempre la stessa chiave, anche a distanza di chiamate', async () => {
    const uno = decrypt(await dbKeyEscrowCiphertext(SK, PK), getConversationKey(SK, PK))
    const due = decrypt(await dbKeyEscrowCiphertext(SK, PK), getConversationKey(SK, PK))
    expect(uno).toBe(due)
  })
})
