import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'

let _privateKeyBuf: Uint8Array | null = null

// Chiave AES-GCM-256 derivata dalla privkey tramite HKDF.
// Non estraibile (extractable: false) — il browser la tiene in KeyStore nativo.
let _dbKey: CryptoKey | null = null

export async function storeKeyBytes(privkeyHex: string): Promise<void> {
  if (_privateKeyBuf) _privateKeyBuf.fill(0)
  _privateKeyBuf = hexToBytes(privkeyHex)
  _dbKey = await _deriveDbKey(_privateKeyBuf)
}

export function zeroizeKeyBytes(): void {
  if (_privateKeyBuf) {
    // Sovrascrittura con dati casuali + fill(0): difesa in profondità contro
    // ottimizzazioni del runtime che potrebbero ignorare il solo fill(0).
    crypto.getRandomValues(_privateKeyBuf)
    _privateKeyBuf.fill(0)
    _privateKeyBuf = null
  }
  // CryptoKey non estraibile: basta nullare il riferimento.
  _dbKey = null
}

export function getPrivateKeyBytes(): Uint8Array | null {
  return _privateKeyBuf
}

// Restituisce la chiave di cifratura DB se disponibile (login con chiave locale).
// Null con login NIP-07: la privkey non è mai accessibile a JS, impossibile derivare.
export function getDbKey(): CryptoKey | null {
  return _dbKey
}

// HKDF(SHA-256, privkey, salt="flectos-db-v1", info="messages") → AES-GCM-256
async function _deriveDbKey(keyMaterial: Uint8Array): Promise<CryptoKey> {
  // new Uint8Array(keyMaterial) crea una copia con ArrayBuffer plain — necessario
  // perché hexToBytes restituisce Uint8Array<ArrayBufferLike> che TypeScript non
  // accetta come BufferSource nelle API WebCrypto.
  const baseKey = await crypto.subtle.importKey(
    'raw', new Uint8Array(keyMaterial), { name: 'HKDF' }, false, ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('flectos-db-v1'),
      info: new TextEncoder().encode('messages'),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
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
