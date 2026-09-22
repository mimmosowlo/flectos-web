// Il giro completo dello sblocco con passkey: PRF → chiave → blob → chiave.
//
// Da FL-07 lo sblocco avviene DENTRO il crypto worker (`UNWRAP_PRIVKEY_PRF`), che
// poi custodisce la privkey. Qui si prova il nucleo che quel caso usa —
// `derivePasskeyKey` + `unwrapWithPasskey` — perché è la parte che il worker non
// può sbagliare in silenzio: se la derivazione dal PRF divergesse da quella usata
// all'enroll, ogni blob scritto in precedenza diventerebbe indecifrabile, e
// l'utente scoprirebbe di aver perso l'identità solo al primo sblocco.
//
// Il controllo di coerenza "la chiave decifrata è quella dell'identità attesa" è
// l'ultima riga del caso nel worker, e si prova QUI come proprietà: la chiave
// sbagliata non produce la pubkey attesa.
import { describe, it, expect } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { derivePasskeyKey, unwrapWithPasskey, wrapWithPasskey } from '../passkeyKey'

const PRF = crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer
const ALTRO_PRF = crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer

const SK = generateSecretKey()
const PK = getPublicKey(SK)

describe('sblocco del blob passkey', () => {
  it('cifra e riottiene esattamente la privkey', async () => {
    const aesKey = await derivePasskeyKey(PRF)
    const { iv, ct } = await wrapWithPasskey(aesKey, SK)

    const plain = await unwrapWithPasskey(await derivePasskeyKey(PRF), iv, new Uint8Array(ct))

    expect(bytesToHex(new Uint8Array(plain))).toBe(bytesToHex(SK))
  })

  it('la derivazione dal PRF e\' deterministica: due sblocchi danno la stessa chiave', async () => {
    // È il presupposto dell'intera funzione: il PRF è lo stesso a ogni asserzione,
    // quindi la chiave AES che apre il blob lo è altrettanto. Un salt variabile
    // qui renderebbe illeggibili tutti i blob già scritti.
    const uno = await derivePasskeyKey(PRF)
    const due = await derivePasskeyKey(PRF)
    const { iv, ct } = await wrapWithPasskey(uno, SK)
    const plain = await unwrapWithPasskey(due, iv, new Uint8Array(ct))
    expect(bytesToHex(new Uint8Array(plain))).toBe(bytesToHex(SK))
  })

  it('un PRF diverso NON decifra: fallisce invece di restituire spazzatura', async () => {
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF), SK)
    await expect(
      unwrapWithPasskey(await derivePasskeyKey(ALTRO_PRF), iv, new Uint8Array(ct)),
    ).rejects.toThrow()
  })

  it('un ciphertext manomesso NON decifra (AES-GCM autentica)', async () => {
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF), SK)
    const guasto = new Uint8Array(ct)
    guasto[0] ^= 0xff
    await expect(unwrapWithPasskey(await derivePasskeyKey(PRF), iv, guasto)).rejects.toThrow()
  })

  it('la chiave decifrata identifica l\'identita\': e\' il controllo che fa il worker', async () => {
    // Il worker rifiuta la chiave se `getPublicKey(plain) !== expectedPubkey`, e lo
    // fa PRIMA di accettarla: la verifica non e' un dettaglio, e' cio' che impedisce
    // di aprire una sessione con la chiave sbagliata.
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF), SK)
    const plain = await unwrapWithPasskey(await derivePasskeyKey(PRF), iv, new Uint8Array(ct))
    expect(getPublicKey(plain)).toBe(PK)

    // Identita' diversa: la stessa chiave non la identifica, quindi il worker
    // solleva CRYPTO_KEY_MISMATCH invece di usarla per firmare.
    const altra = getPublicKey(generateSecretKey())
    expect(getPublicKey(plain)).not.toBe(altra)
  })

  it('un blob di un\'altra identita\' non produce la pubkey attesa', async () => {
    const altraSk = generateSecretKey()
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF), altraSk)
    const plain = await unwrapWithPasskey(await derivePasskeyKey(PRF), iv, new Uint8Array(ct))
    // Si decifra (stesso PRF) ma la pubkey NON e' quella attesa: e' il caso del
    // blob sbagliato, che il worker deve respingere.
    expect(getPublicKey(plain)).not.toBe(PK)
  })
})
