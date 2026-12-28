// La DB-key del Drive: derivazione dalla privkey e costruzione dell'escrow.
//
// Vive in un modulo a parte, senza stato, perché la usano DUE punti dello stesso
// worker (la derivazione per il main thread e la costruzione del ciphertext di
// escrow) e perché così si può provare in Node senza un browser.
//
// ── FL-07 (audit 2026-09-21): perché l'escrow si costruisce QUI ─────────────
//
// L'escrow NIP-78 è la DB-key cifrata verso sé, pubblicata sui relay. Prima la
// costruiva il main thread, e per farlo aveva bisogno del valore GREZZO della
// chiave: il client del worker esportava i 32 byte HKDF e li consegnava a JS. Il
// ciphertext di escrow è pubblico — chiunque lo scarica — quindi il valore in
// chiaro serviva solo a chi lo pubblicava: costruirlo dentro il worker toglie
// dal main thread una copia della chiave che non serviva a niente.
//
// Il contratto è quello che conta, ed è l'unica cosa che può rompersi in
// silenzio: l'escrow deve contenere ESATTAMENTE i 32 byte che il main thread usa
// come chiave del Drive. Se le due derivazioni divergessero, l'escrow
// punterebbe a una chiave che non decifra niente e nessun Drive si
// riaprirebbe: nessun errore, nessun log, solo manifest illeggibili. Per questo
// la derivazione è UNA sola funzione, usata da entrambi i percorsi, e il test
// `dbKey.test.ts` la insegue end-to-end (deriva, cifra, decifra, confronta).
import { bytesToHex } from '@noble/hashes/utils.js'
import { getConversationKey, encrypt } from 'nostr-tools/nip44'

/** Separatore di dominio della DB-key. Non cambiarlo: cambierebbe la chiave. */
export const DB_KEY_HKDF_SALT = new TextEncoder().encode('flectos-db-v1')
export const DB_KEY_HKDF_INFO = new TextEncoder().encode('messages')

/**
 * La DB-key del Drive (AES-GCM-256) derivata dalla privkey con HKDF-SHA256.
 *
 * `estraibile` è l'unica differenza fra i due usi, ed è deliberata:
 *  - `false` per la chiave che va al main thread (cifra/decifra manifest e
 *    chunk): il materiale non deve poter essere riesportato da JS;
 *  - `true` per quella che serve a COSTRUIRE l'escrow, che deve poter esportare
 *    i byte per cifrarli. Quella copia non esce mai dal worker.
 *
 * Sono due oggetti distinti con lo stesso valore: derivare due volte costa
 * qualche microsecondo e evita di consegnare al main thread una chiave
 * estraibile solo per poter pubblicare un blob.
 */
export async function deriveDbKeyAes(privkeyBytes: Uint8Array, estraibile: boolean): Promise<CryptoKey> {
  const copy = new Uint8Array(privkeyBytes)
  try {
    const baseKey = await crypto.subtle.importKey(
      'raw', copy, { name: 'HKDF' }, false, ['deriveKey'],
    )
    return await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: DB_KEY_HKDF_SALT, info: DB_KEY_HKDF_INFO },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      estraibile,
      ['encrypt', 'decrypt'],
    )
  } finally {
    copy.fill(0)
  }
}

/**
 * Il ciphertext di escrow della DB-key: la chiave in hex, NIP-44 verso sé.
 *
 * Il formato del `content` è quello che ogni login sa rileggere (web e Android):
 * l'hex della chiave, nient'altro. Android fa la stessa cosa in
 * `DriveRepository`, quindi un valore con una forma diversa renderebbe il Drive
 * illeggibile su una delle due piattaforme.
 *
 * Va chiamata con la privkey LOCALE: per i login remoti il worker non ha la
 * chiave, e il chiamante ripiega sul signer (vedi `driveDbKey.ts`).
 */
export async function dbKeyEscrowCiphertext(privkeyBytes: Uint8Array, selfPubkey: string): Promise<string> {
  const key = await deriveDbKeyAes(privkeyBytes, true)
  const raw = await crypto.subtle.exportKey('raw', key)
  const rawBytes = new Uint8Array(raw)
  let convKey: Uint8Array | null = null
  try {
    convKey = getConversationKey(privkeyBytes, selfPubkey)
    return encrypt(bytesToHex(rawBytes), convKey)
  } finally {
    rawBytes.fill(0)
    convKey?.fill(0)
  }
}
