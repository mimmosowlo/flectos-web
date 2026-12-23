// Il formato del blob di backup della passkey, e la sua VERSIONE (FL-10).
//
// ── Che cosa si può ruotare, e che cosa no ─────────────────────────────────
//
// Il finding dice: "l'nsec protetto da passkey è depositato su relay pubblici
// sotto una chiave permanente e non rotabile". La seconda metà è quella su cui
// si può agire, e va precisata, perché la formulazione ovvia non funziona.
//
// Non è ruotabile la nsec: è l'identità, e un ciphertext compromesso resta
// decifrabile per sempre con il segreto che l'ha prodotto. L'unica revoca di una
// nsec è abbandonare l'identità, e questo nessuna versione del formato lo cambia.
//
// È invece ruotabile la CHIAVE CHE AVVOLGE la nsec, e prima non lo era per un
// motivo preciso: i parametri della KDF erano CODICE, non dati. Il salt era una
// costante di modulo (`HKDF_SALT_LEGACY`) e il blob non portava né versione né
// salt, quindi cambiare la derivazione avrebbe reso indecifrabile ogni blob già
// pubblicato. Una porta a senso unico: nessuno l'avrebbe mai attraversata.
//
// Con `v` e `kdfSalt` DENTRO il blob, i parametri diventano dati:
//  - un blob senza `v` è la versione 1 e si apre con la derivazione storica
//    (salt vuoto), per sempre — la compatibilità non è una gentilezza, è il
//    motivo per cui questo modulo esiste;
//  - un blob `v: 2` porta il proprio salt casuale di 32 byte;
//  - quando lo sblocco riesce su un blob vecchio, il blob viene ri-avvolto alla
//    versione corrente (`daRiAvvolgere`): l'utente non deve fare niente, e la
//    migrazione avviene da sola alla prima apertura.
//
// Perché il salt casuale è un miglioramento e non un cosmetico: con il salt
// vuoto, tutte le identità di tutte le installazioni condividevano lo stesso
// input di derivazione. Con un salt per blob, ogni identità ha una derivazione
// indipendente, quindi un PRF che collidesse (o una svista in un percorso) non
// attraversa le identità.
//
// ── Quello che NON si può fare, e perché ──────────────────────────────────
//
// Il salt del `prf.eval` — quello che l'autenticatore mescola — NON può diventare
// per-identità: nel login cross-device la pubkey si conosce solo DOPO
// l'asserzione (arriva nello userHandle), ma il salt va fornito DENTRO
// l'asserzione. Servirebbe un secondo prompt biometrico a ogni sblocco a freddo,
// cioè una regressione di usabilità che il piano vieta. Resta quindi la costante
// globale, e il salt per-blob qui sopra è la parte di rotazione che si può
// ottenere senza toccare l'esperienza.
//
// ── Perché non c'è una scadenza sui relay ─────────────────────────────────
//
// Il piano suggerisce "TTL lato relay". Un `expiration` sull'evento di backup
// significa che i relay CANCELLANO il blob: l'utente che non apre l'app per il
// periodo scelto perde la possibilità di recuperare l'identità su un device
// nuovo, che è esattamente lo scenario per cui la funzione esiste. Sarebbe una
// perdita di dati silenziosa in cambio di una riduzione di esposizione di un
// ciphertext che, senza la passkey, non è leggibile. Non è implementata, ed è
// una deviazione dichiarata (vedi il documento di stato).

/** La versione che scriviamo oggi. Le versioni si aggiungono, non si riusano. */
export const VERSIONE_BLOB_CORRENTE = 2

/** La versione dei blob senza campo `v`, scritti prima di FL-10. */
export const VERSIONE_LEGACY = 1

/** I campi che ogni versione ha in comune: il ciphertext e come aprirlo. */
export interface BlobCifrato {
  credentialId: string // base64
  iv: string // base64
  ct: string // base64
  /** Assente = versione 1 (derivazione storica, salt vuoto). */
  v?: number
  /** Solo da `v: 2`: salt HKDF casuale di 32 byte, base64. Non è un segreto. */
  kdfSalt?: string
}

/** La versione di un blob. Un blob senza `v` è la 1: è la regola che rende possibile la migrazione. */
export function versioneDi(blob: BlobCifrato): number {
  return typeof blob.v === 'number' && Number.isFinite(blob.v) ? blob.v : VERSIONE_LEGACY
}

/**
 * True se il blob va ri-avvolto alla versione corrente.
 *
 * Una versione FUTURA (`v` maggiore della corrente) NON si ri-avvolge: significa
 * che un altro client più recente l'ha scritto, e riscriverlo con la nostra
 * derivazione più vecchia lo peggiorerebbe. Se non sappiamo aprirlo, l'errore
 * arriva dalla decifratura, che è il posto giusto per accorgersene.
 */
export function daRiAvvolgere(blob: BlobCifrato): boolean {
  return versioneDi(blob) < VERSIONE_BLOB_CORRENTE
}

/**
 * Un salt HKDF nuovo per un blob: 32 byte casuali.
 *
 * `Uint8Array<ArrayBuffer>` e non `Uint8Array`: WebCrypto non accetta un buffer
 * che potrebbe essere uno SharedArrayBuffer, e il tipo lo dice qui invece che a
 * ogni chiamante.
 */
export function nuovoSalt(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(32))
}

/**
 * Il salt HKDF da usare per aprire (o ri-aprire) un blob.
 *
 * È l'unico punto in cui la versione diventa comportamento, ed è per questo che
 * è una funzione pura e testata: se sbagliasse, i blob vecchi diventerebbero
 * indecifrabili e l'utente lo scoprirebbe solo su un device nuovo, quando la
 * copia locale non c'è più.
 */
export function saltDi(blob: BlobCifrato): Uint8Array<ArrayBuffer> {
  if (versioneDi(blob) < VERSIONE_BLOB_CORRENTE) return new Uint8Array(0) // storica
  return daBase64(blob.kdfSalt ?? '')
}

/** base64 → byte. Vuoto o malformato → salt vuoto, che è la derivazione storica. */
function daBase64(s: string): Uint8Array<ArrayBuffer> {
  if (!s) return new Uint8Array(0)
  try {
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return new Uint8Array(0)
  }
}

/** byte → base64. */
export function aBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

/**
 * Il blob da SCRIVERE, alla versione corrente.
 *
 * Il campo `v` si scrive sempre, anche quando coincide con la versione legacy:
 * un blob che dichiara la propria versione è un blob che si può migrare, e la
 * prossima migrazione deve poter distinguere "vecchio per scelta" da "vecchio
 * perché scritto prima".
 */
export function blobCorrente(
  credentialId: string,
  iv: string,
  ct: string,
  kdfSalt: string,
): BlobCifrato & { v: number; kdfSalt: string } {
  return { credentialId, iv, ct, v: VERSIONE_BLOB_CORRENTE, kdfSalt }
}
