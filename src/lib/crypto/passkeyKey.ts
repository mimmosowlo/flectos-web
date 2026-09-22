// Derivazione della chiave AES-GCM dal segreto PRF della passkey (WebAuthn).
//
// Vive in un modulo a parte, e senza dipendenze oltre a WebCrypto, perché la usano
// DUE contesti: il main thread (che deve cifrare al momento della creazione, dove
// la privkey è già in mano all'utente che l'ha appena inserita) e il crypto worker
// (che cifra la privkey che vive dentro di lui). Duplicare la derivazione
// significherebbe che un giorno le due copie divergono e i blob già scritti
// diventano indecifrabili: nessun test lo direbbe, perché il blob si legge solo
// con la chiave giusta.
//
// FL-07 (audit 2026-09-21): è anche il motivo per cui il worker non accetta più
// una chiave AES dal chiamante. Con `payload.aesKey` qualunque script della stessa
// origin poteva fornire una chiave propria e farsi restituire l'nsec avvolto sotto
// una chiave che conosceva. Il worker ora riceve il PRF e deriva da sé: per
// ottenere quella chiave serve un'asserzione WebAuthn, cioè l'utente.

/**
 * Il salt HKDF dei blob scritti PRIMA della versione 2: vuoto.
 *
 * È esportato perché è un valore storico, non un dettaglio interno: i blob già
 * sui relay sono stati cifrati con questo salt, e finché esistono va usato
 * esattamente questo. Cambiarlo significa rendere illeggibili tutte le identità
 * già salvate — nessun errore, solo "backup mancante" al primo sblocco su un
 * device nuovo.
 */
export const HKDF_SALT_LEGACY = new Uint8Array(0)

/** Separatore di dominio della chiave che protegge la nsec. */
export const PASSKEY_HKDF_INFO = new TextEncoder().encode('flectos-passkey-aes-gcm-v1')

/**
 * Chiave AES-GCM-256 dal segreto PRF, con HKDF-SHA256 (separazione di dominio).
 * Non estraibile: il materiale non deve poter uscire dal contesto che la usa.
 *
 * FL-10: il `salt` è un parametro, non più una costante di modulo. Con la
 * costante, TUTTE le identità di TUTTE le installazioni condividevano lo stesso
 * input della derivazione, e — molto peggio — i parametri della KDF non erano
 * dati ma codice: cambiare la derivazione avrebbe reso indecifrabili i blob già
 * pubblicati, quindi non si sarebbe potuta cambiare mai. Ora il salt sta nel
 * blob (`src/lib/crypto/passkeyBlob.ts`), e il valore di default resta quello
 * storico, così i blob vecchi continuano ad aprirsi con la stessa identica
 * derivazione di prima.
 */
export async function derivePasskeyKey(
  prfOutput: ArrayBuffer,
  info: BufferSource = PASSKEY_HKDF_INFO,
  salt: BufferSource = HKDF_SALT_LEGACY,
): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** IV casuale di 12 byte, come vuole AES-GCM. */
export function newIv(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(12))
}

/** Cifra `plaintext` con la chiave della passkey. IV nuovo a ogni chiamata. */
export async function wrapWithPasskey(
  key: CryptoKey,
  plaintext: Uint8Array,
): Promise<{ iv: Uint8Array; ct: ArrayBuffer }> {
  const iv = newIv()
  // `as BufferSource`: stessa forma usata in `blobCrypto.ts`. Con `lib: DOM` e
  // target ES2020 il tipo di `Uint8Array` include `ArrayBufferLike`, che
  // WebCrypto non accetta nella sua firma.
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext as BufferSource,
  )
  return { iv, ct }
}

/** Decifra. Lancia se il PRF è sbagliato: AES-GCM autentica, non restituisce spazzatura. */
export async function unwrapWithPasskey(
  key: CryptoKey,
  iv: Uint8Array,
  ct: Uint8Array,
): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ct as BufferSource,
  )
  return new Uint8Array(plain)
}
