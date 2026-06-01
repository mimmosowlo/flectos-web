import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'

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
  return await window.nostr.getPublicKey()
}
