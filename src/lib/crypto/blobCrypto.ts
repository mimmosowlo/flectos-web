// Helper AES-GCM per blob/JSON cifrati (Fase Drive). Output = IV(12)‖ciphertext,
// stesso schema di backup/snapshot.ts. PURI (Web Crypto), testabili e riusabili.
// Usati per: il manifest del drive (cifrato con la DB-key) e i singoli file
// (cifrati con una chiave per-file, così un file si può condividere da solo).

import { t } from '../../i18n'

const IV_LEN = 12

export async function encryptBytes(data: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, data as BufferSource)
  const out = new Uint8Array(IV_LEN + ct.byteLength)
  out.set(iv, 0)
  out.set(new Uint8Array(ct), IV_LEN)
  return out
}

export async function decryptBytes(bytes: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  if (bytes.length <= IV_LEN) throw new Error(t('crypto.error.blobTooShort'))
  const iv = bytes.slice(0, IV_LEN)
  const ct = bytes.slice(IV_LEN)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource)
  return new Uint8Array(pt)
}

export async function encryptJson(obj: unknown, key: CryptoKey): Promise<Uint8Array> {
  return encryptBytes(new TextEncoder().encode(JSON.stringify(obj)), key)
}

export async function decryptJson<T>(bytes: Uint8Array, key: CryptoKey): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await decryptBytes(bytes, key))) as T
}

// --- chiavi AES per-file ------------------------------------------------------

export async function generateFileKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

export async function exportKeyB64(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key))
  let s = ''
  for (let i = 0; i < raw.length; i++) s += String.fromCharCode(raw[i])
  return btoa(s)
}

export async function importKeyB64(b64: string): Promise<CryptoKey> {
  const bin = atob(b64)
  const raw = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i)
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
}
