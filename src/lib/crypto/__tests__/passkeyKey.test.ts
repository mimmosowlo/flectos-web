// FL-07 (audit 2026-09-21): la chiave della passkey non si passa più al worker
// già pronta, si deriva DENTRO il worker dal segreto PRF. Con `payload.aesKey`
// qualunque script della stessa origin poteva fornire una chiave propria e farsi
// restituire l'nsec avvolto sotto una chiave che conosceva: un oracolo di
// esfiltrazione. Per ottenere la chiave serve ora il PRF, cioè un'asserzione
// WebAuthn dell'utente.
//
// Qui si testa la derivazione condivisa fra main thread e worker: se le due parti
// divergessero, i blob già scritti diventerebbero illeggibili e nessun test
// funzionale se ne accorgerebbe (il blob si legge solo con la chiave giusta).
import { describe, it, expect } from 'vitest'
import {
  derivePasskeyKey,
  wrapWithPasskey,
  unwrapWithPasskey,
  newIv,
  PASSKEY_HKDF_INFO,
} from '../passkeyKey'

const PRF = () => crypto.getRandomValues(new Uint8Array(32)).buffer
const PRIVKEY = crypto.getRandomValues(new Uint8Array(32))

describe('derivePasskeyKey + wrap/unwrap', () => {
  it('round trip: stesso PRF, stessa chiave, stesso segreto', async () => {
    const prf = PRF()
    const key1 = await derivePasskeyKey(prf)
    const { iv, ct } = await wrapWithPasskey(key1, PRIVKEY)

    // Il worker deriva per conto suo dallo stesso PRF: è il caso reale dello
    // sblocco, dove la chiave non attraversa mai il confine.
    const key2 = await derivePasskeyKey(prf)
    const plain = await unwrapWithPasskey(key2, iv, new Uint8Array(ct))
    expect(Array.from(plain)).toEqual(Array.from(PRIVKEY))
  })

  it('PRF diverso: la decifratura FALLISCE (AES-GCM autentica, non restituisce spazzatura)', async () => {
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF()), PRIVKEY)
    const altra = await derivePasskeyKey(PRF())
    await expect(unwrapWithPasskey(altra, iv, new Uint8Array(ct))).rejects.toThrow()
  })

  it('dominio separato: `info` diversa = chiave diversa (un uso non apre l altro)', async () => {
    const prf = PRF()
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(prf), PRIVKEY)
    const altraInfo = new TextEncoder().encode('flectos-passkey-secret-v1')
    const chiaveAltroDominio = await derivePasskeyKey(prf, altraInfo)
    await expect(unwrapWithPasskey(chiaveAltroDominio, iv, new Uint8Array(ct))).rejects.toThrow()
  })

  it('la chiave derivata non è estraibile: il materiale non esce dal contesto', async () => {
    const key = await derivePasskeyKey(PRF())
    expect(key.extractable).toBe(false)
    expect(key.usages.sort()).toEqual(['decrypt', 'encrypt'])
  })

  it('il separatore di dominio è quello che il prodotto usava prima (i blob esistenti restano leggibili)', () => {
    // Retrocompatibilità: questo valore è scritto nei blob già in circolazione.
    // Cambiarlo renderebbe illeggibile ogni passkey esistente.
    expect(new TextDecoder().decode(PASSKEY_HKDF_INFO)).toBe('flectos-passkey-aes-gcm-v1')
  })

  it('IV nuovo a ogni cifratura (stesso segreto, ciphertext diverso)', async () => {
    const key = await derivePasskeyKey(PRF())
    const a = await wrapWithPasskey(key, PRIVKEY)
    const b = await wrapWithPasskey(key, PRIVKEY)
    expect(Array.from(a.iv)).not.toEqual(Array.from(b.iv))
    expect(newIv().length).toBe(12)
  })
})
