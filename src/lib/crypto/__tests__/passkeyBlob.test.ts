// Il formato versionato del blob di backup della passkey (FL-10).
//
// Qui vive la proprietà che può distruggere delle identità: un blob scritto con
// una derivazione deve continuare ad aprirsi con QUELLA derivazione, anche dopo
// che il codice ha imparato a scriverne una nuova. Se `saltDi` sbagliasse, la
// decifratura fallirebbe e l'utente lo scoprirebbe solo su un device nuovo,
// quando la copia locale non c'è più — cioè nel momento in cui il backup serve.
//
// Per questo il primo test non prova la funzione nuova: prova che il percorso
// VECCHIO (salt vuoto) è ancora quello giusto per un blob senza `v`.
import { describe, it, expect } from 'vitest'
import { generateSecretKey } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { derivePasskeyKey, unwrapWithPasskey, wrapWithPasskey } from '../passkeyKey'
import {
  VERSIONE_BLOB_CORRENTE, VERSIONE_LEGACY, aBase64, blobCorrente, daRiAvvolgere,
  nuovoSalt, saltDi, versioneDi, type BlobCifrato,
} from '../passkeyBlob'

const PRF = crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer
const SK = generateSecretKey()

/** Un blob come lo scriveva il codice prima di FL-10: senza `v`, senza salt. */
const BLOB_LEGACY: BlobCifrato = { credentialId: 'x', iv: 'y', ct: 'z' }

describe('versione del blob', () => {
  it('un blob senza `v` e\' la versione 1: e\' la regola che rende possibile la migrazione', () => {
    expect(versioneDi(BLOB_LEGACY)).toBe(VERSIONE_LEGACY)
    expect(daRiAvvolgere(BLOB_LEGACY)).toBe(true)
  })

  it('un blob alla versione corrente non si ri-avvolge', () => {
    const blob = blobCorrente('cred', 'iv', 'ct', aBase64(nuovoSalt()))
    expect(versioneDi(blob)).toBe(VERSIONE_BLOB_CORRENTE)
    expect(daRiAvvolgere(blob)).toBe(false)
  })

  it('un blob di una versione FUTURA non si ri-avvolge: non lo declassiamo', () => {
    // Se un altro client più recente ha scritto un blob che non sappiamo aprire,
    // riscriverlo con la nostra derivazione più vecchia sarebbe un peggioramento.
    const futuro: BlobCifrato = { credentialId: 'c', iv: 'i', ct: 't', v: 99 }
    expect(daRiAvvolgere(futuro)).toBe(false)
  })

  it('un `v` non numerico vale come assente', () => {
    // Il blob arriva da un relay: e' JSON di terzi, e un campo sporco non deve
    // decidere la derivazione. Si ricade sulla versione storica, che e' quella
    // che si sa leggere.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(versioneDi({ ...BLOB_LEGACY, v: 'due' } as any)).toBe(VERSIONE_LEGACY)
  })
})

describe('salt della derivazione', () => {
  it('il blob legacy usa il salt VUOTO, cioe\' la derivazione storica', () => {
    expect(Array.from(saltDi(BLOB_LEGACY))).toEqual([])
  })

  it('il blob corrente usa il salt che porta dentro, di 32 byte', () => {
    const salt = nuovoSalt()
    const blob = blobCorrente('c', 'i', 't', aBase64(salt))
    expect(Array.from(saltDi(blob))).toEqual(Array.from(salt))
    expect(saltDi(blob)).toHaveLength(32)
  })

  it('due salt nuovi sono diversi', () => {
    expect(bytesToHex(nuovoSalt())).not.toBe(bytesToHex(nuovoSalt()))
  })

  it('un salt illeggibile degrada al salt vuoto, non lancia', () => {
    // Cio' che accade dopo e' un errore di decifratura (AES-GCM autentica), che il
    // chiamante sa mostrare. Lanciare qui darebbe invece un errore di parsing in
    // mezzo allo sblocco.
    const rotto: BlobCifrato = { credentialId: 'c', iv: 'i', ct: 't', v: 2, kdfSalt: '***' }
    expect(Array.from(saltDi(rotto))).toEqual([])
  })
})

describe('compatibilita\': il giro completo, vecchio e nuovo', () => {
  it('un blob scritto con la derivazione STORICA si apre ancora, dopo il cambio di formato', async () => {
    // Il caso che conta: l'utente ha un blob sui relay scritto prima di FL-10.
    // La derivazione nuova (salt casuale) non lo aprirebbe; il percorso legacy si'.
    const legacyKey = await derivePasskeyKey(PRF) // nessun salt = salt vuoto
    const { iv, ct } = await wrapWithPasskey(legacyKey, SK)

    const riaperto = await unwrapWithPasskey(
      await derivePasskeyKey(PRF, undefined, saltDi(BLOB_LEGACY)),
      iv,
      new Uint8Array(ct),
    )
    expect(bytesToHex(new Uint8Array(riaperto))).toBe(bytesToHex(SK))
  })

  it('un blob nuovo si apre con il SUO salt, e non con quello storico', async () => {
    const salt = nuovoSalt()
    const { iv, ct } = await wrapWithPasskey(await derivePasskeyKey(PRF, undefined, salt), SK)
    const blob = blobCorrente('c', aBase64(iv), aBase64(new Uint8Array(ct)), aBase64(salt))

    const riaperto = await unwrapWithPasskey(
      await derivePasskeyKey(PRF, undefined, saltDi(blob)),
      iv,
      new Uint8Array(ct),
    )
    expect(bytesToHex(new Uint8Array(riaperto))).toBe(bytesToHex(SK))

    // Con il salt vuoto lo stesso ciphertext NON si apre: i due percorsi sono
    // davvero distinti, non due nomi per la stessa derivazione.
    await expect(
      unwrapWithPasskey(await derivePasskeyKey(PRF), iv, new Uint8Array(ct)),
    ).rejects.toThrow()
  })
})
