import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { getCryptoWorker } from './workerClient'
import { flushDbKeyReady } from './dbKeyEvents'
import { flushDeferredWrites } from '../db/atRestPolicy'
import { t } from '../../i18n'
import { useAuthStore } from '../../store/authStore'

// Chiave AES-GCM-256 derivata dalla privkey tramite HKDF nel Worker.
// Non estraibile (extractable: false), il browser la tiene in KeyStore nativo.
let _dbKey: CryptoKey | null = null
let _dbKeyOwner: string | null = null
let keyGeneration = 0

function activeIdentity(): string {
  // Persisted stores may hydrate while the auth module is being initialized.
  try { return useAuthStore.getState().publicKey } catch { return '' }
}

export async function storeKeyBytes(privkeyHex: string, owner = getPublicKey(hexToBytes(privkeyHex)), notify = true): Promise<void> {
  if (getPublicKey(hexToBytes(privkeyHex)) !== owner) throw new Error('KEY_IDENTITY_MISMATCH')
  await getCryptoWorker().storeKey(privkeyHex)
  await adoptStoredKey(owner, notify)
}

/** Derive first; activation/flush during an account switch happens AFTER DB+auth. */
export async function adoptStoredKey(owner?: string, notify = true): Promise<void> {
  const generation = ++keyGeneration
  const expectedOwner = owner ?? await getCryptoWorker().getPubkey()
  const key = await getCryptoWorker().deriveDbKey(expectedOwner)
  if (generation !== keyGeneration) throw new Error('KEY_IDENTITY_CHANGED')
  _dbKey = key
  _dbKeyOwner = expectedOwner
  if (notify && expectedOwner === activeIdentity()) {
    flushDbKeyReady()
    void flushDeferredWrites()
  }
}

export async function zeroizeKeyBytes(): Promise<void> {
  // Invalidate pending imports immediately, even while ZEROIZE waits on the worker.
  clearDbKey()
  await getCryptoWorker().zeroize()
}

export function getDbKey(): CryptoKey | null {
  return _dbKeyOwner === activeIdentity() ? _dbKey : null
}

/** A late remote signer response must never replace another account's key. */
export async function setDbKeyFromRawHex(hex: string, owner = activeIdentity()): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(t('auth.error.dbKeyInvalid'))
  const generation = keyGeneration
  const key = await crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(hex)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  if (generation !== keyGeneration || owner !== activeIdentity()) return false
  _dbKey = key
  _dbKeyOwner = owner
  flushDbKeyReady()
  void flushDeferredWrites()
  return true
}

export function clearDbKey(): void {
  keyGeneration++
  _dbKey = null
  _dbKeyOwner = null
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
