import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { getCryptoWorker } from './workerClient'
import { flushDbKeyReady } from './dbKeyEvents'

// Chiave AES-GCM-256 derivata dalla privkey tramite HKDF nel Worker.
// Non estraibile (extractable: false) — il browser la tiene in KeyStore nativo.
let _dbKey: CryptoKey | null = null

export async function storeKeyBytes(privkeyHex: string): Promise<void> {
  await getCryptoWorker().storeKey(privkeyHex)
  _dbKey = await getCryptoWorker().deriveDbKey()
  // La DB key è ora disponibile: ricarica gli store cifrati at-rest (che all'import
  // non potevano decifrarsi) — vedi encryptedStorage.
  flushDbKeyReady()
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
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('DB key non valida (attesi 32 byte hex)')
  _dbKey = await crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(hex)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  flushDbKeyReady()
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
  if (decoded.type !== 'nsec') throw new Error('Formato non valido')
  if (decoded.data.length !== 32) throw new Error('Chiave privata corrotta: lunghezza errata')
  return bytesToHex(decoded.data)
}

export function exportToNsec(privateKeyHex: string): string {
  return nip19.nsecEncode(hexToBytes(privateKeyHex))
}

export async function loginWithExtension(): Promise<string> {
  if (!window.nostr) throw new Error('Nessuna estensione Nostr trovata')
  const pubkey = await window.nostr.getPublicKey()
  if (!/^[0-9a-f]{64}$/i.test(pubkey)) {
    throw new Error('Pubkey non valida ricevuta dall\'estensione (atteso 64 hex)')
  }
  return pubkey
}
