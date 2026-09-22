import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { getCryptoWorker } from './workerClient'
import { flushDbKeyReady } from './dbKeyEvents'
import { flushDeferredWrites } from '../db/atRestPolicy'
import { t } from '../../i18n'

// Chiave AES-GCM-256 derivata dalla privkey tramite HKDF nel Worker.
// Non estraibile (extractable: false), il browser la tiene in KeyStore nativo.
let _dbKey: CryptoKey | null = null

export async function storeKeyBytes(privkeyHex: string): Promise<void> {
  await getCryptoWorker().storeKey(privkeyHex)
  await adoptStoredKey()
}

/**
 * Adotta la chiave che è GIÀ nel worker: deriva la DB-key e sblocca ciò che la
 * aspettava.
 *
 * FL-07: lo sblocco con passkey decifra la privkey dentro il crypto worker, che
 * la custodisce — quindi il main thread non ha un hex da consegnare con
 * `storeKey`. Il resto del lavoro è identico: derivare la DB-key at-rest,
 * ricaricare gli store cifrati e svuotare la coda delle scritture rinviate
 * (FL-06). Se questa funzione e `storeKeyBytes` divergessero, un login con
 * passkey resterebbe senza DB-key o senza flush, e i sintomi sarebbero i
 * peggiori: dati cifrati che non si leggono e scritture che non arrivano.
 */
export async function adoptStoredKey(): Promise<void> {
  _dbKey = await getCryptoWorker().deriveDbKey()
  // La DB key è ora disponibile: ricarica gli store cifrati at-rest (che all'import
  // non potevano decifrarsi), vedi encryptedStorage.
  flushDbKeyReady()
  // FL-06: e finalmente esegui le scritture che erano state RINVIATE invece di
  // finire in chiaro in IndexedDB (vedi atRestPolicy).
  void flushDeferredWrites()
}

export async function zeroizeKeyBytes(): Promise<void> {
  await getCryptoWorker().zeroize()
  _dbKey = null
  // DB key azzerata (logout/blocco): svuota gli store cifrati dalla memoria.
  flushDbKeyReady()
}

// Restituisce la chiave di cifratura DB se disponibile.
// Null se non impostata (login NIP-07/46 con at-rest disattivato o non ancora sbloccato).
export function getDbKey(): CryptoKey | null {
  return _dbKey
}

// Imposta la DB key da 32 byte hex grezzi. Usato dal percorso at-rest per signer
// remoti (#12): la key è casuale e custodita cifrata verso sé dal signer, non
// derivata da una privkey locale. Non estraibile.
export async function setDbKeyFromRawHex(hex: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(t('auth.error.dbKeyInvalid'))
  _dbKey = await crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(hex)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  flushDbKeyReady()
  // FL-06: percorso at-rest dei login remoti. La chiave e' appena arrivata (dopo il
  // signer, anche a distanza di secondi): le scritture rinviate partono adesso, in
  // cifrato. Senza questa riga resterebbero in coda fino al prossimo sblocco.
  void flushDeferredWrites()
}

// Azzera la DB key senza toccare il worker (percorso signer remoto: non c'è privkey
// locale da zeroizzare). Usato dall'opt-out del downgrade at-rest.
export function clearDbKey(): void {
  _dbKey = null
  flushDbKeyReady()
}

export function generateKeyPair() {
  const sk = generateSecretKey()
  return {
    privateKey: bytesToHex(sk),
    publicKey: getPublicKey(sk)
  }
}

export function privateKeyToPublicKey(privateKeyHex: string): string {
  return getPublicKey(hexToBytes(privateKeyHex))
}

export function importFromNsec(nsec: string): string {
  const decoded = nip19.decode(nsec)
  if (decoded.type !== 'nsec') throw new Error(t('auth.error.formatInvalid'))
  if (decoded.data.length !== 32) throw new Error(t('auth.error.privKeyCorrupted'))
  return bytesToHex(decoded.data)
}

export function exportToNsec(privateKeyHex: string): string {
  return nip19.nsecEncode(hexToBytes(privateKeyHex))
}

export async function loginWithExtension(): Promise<string> {
  if (!window.nostr) throw new Error(t('auth.error.noNostrExtension'))
  const pubkey = await window.nostr.getPublicKey()
  if (!/^[0-9a-f]{64}$/i.test(pubkey)) {
    throw new Error(t('auth.error.pubkeyFromExtensionInvalid'))
  }
  return pubkey
}
