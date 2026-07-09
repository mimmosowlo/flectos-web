import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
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

// Restituisce la chiave di cifratura DB se disponibile (login con chiave locale).
// Null con login NIP-07: la privkey non è mai accessibile a JS, impossibile derivare.
export function getDbKey(): CryptoKey | null {
  return _dbKey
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
