import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'

// Uint8Array a livello di modulo: a differenza di una stringa JS (immutabile),
// un array tipizzato può essere azzerato byte per byte prima del rilascio.
let _privateKeyBuf: Uint8Array | null = null

export function storeKeyBytes(privkeyHex: string): void {
  if (_privateKeyBuf) _privateKeyBuf.fill(0)
  _privateKeyBuf = hexToBytes(privkeyHex)
}

export function zeroizeKeyBytes(): void {
  if (_privateKeyBuf) {
    // Sovrascrittura con dati casuali + fill(0): difesa in profondità contro
    // ottimizzazioni del runtime che potrebbero ignorare il solo fill(0).
    crypto.getRandomValues(_privateKeyBuf)
    _privateKeyBuf.fill(0)
    _privateKeyBuf = null
  }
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
