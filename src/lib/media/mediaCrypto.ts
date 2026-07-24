// Media E2EE (NIP-17 kind:15) — cifratura del file PRIMA dell'upload NIP-96.
//
// Flusso invio:  file → AES-GCM-256 (chiave+nonce casuali) → upload del SOLO
//                ciphertext → chiave/nonce/hash viaggiano nei tag del rumor
//                kind:15, che è cifrato NIP-44 dentro seal+gift wrap.
//                Il server NIP-96 (es. nostr.build) vede solo rumore.
// Flusso ricezione: fetch del ciphertext → verifica SHA-256 contro il tag "x"
//                (integrità end-to-end: il server non può sostituire il file)
//                → decrypt → object URL locale per il rendering.
//
// La chiave è monouso per file: comprometterla espone quel singolo media,
// non la conversazione (che resta protetta da NIP-44).

import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import type { FileMeta } from '../nostr/nip17'

export interface EncryptedUpload {
  /** File da caricare al posto dell'originale (ciphertext, octet-stream). */
  encryptedFile: File
  /** Metadati da mettere nei tag del rumor kind:15. */
  meta: FileMeta
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return bytesToHex(new Uint8Array(digest))
}

/**
 * Dimensioni "<w>x<h>" di un'immagine, o undefined se non è un'immagine o la
 * decodifica fallisce. Best-effort: usato solo per riservare lo spazio nella
 * bolla (niente layout shift), mai per logica di sicurezza.
 */
async function imageDim(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) return undefined
  try {
    const bitmap = await createImageBitmap(file)
    const dim = `${bitmap.width}x${bitmap.height}`
    bitmap.close()
    return dim
  } catch {
    return undefined
  }
}

/** Cifra un file con AES-GCM-256 e chiave/nonce casuali monouso. */
export async function encryptFileForUpload(file: File): Promise<EncryptedUpload> {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const plain = await file.arrayBuffer()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain)

  // Nome/tipo neutri: il nome file originale è un metadato che non deve
  // raggiungere il server di upload.
  const encryptedFile = new File([ciphertext], 'file.bin', { type: 'application/octet-stream' })

  return {
    encryptedFile,
    meta: {
      fileType: file.type || 'application/octet-stream',
      encryptionAlgorithm: 'aes-gcm',
      decryptionKey: bytesToHex(keyBytes),
      decryptionNonce: bytesToHex(nonce),
      hash: await sha256Hex(ciphertext),
      size: file.size || undefined,
      dim: await imageDim(file),
    },
  }
}

// Cache LRU degli object URL già decifrati (chiave: url del ciphertext).
// Evita di ri-scaricare e ri-decifrare a ogni re-render della bolla. Bounded:
// oltre MAX_CACHED il blob meno recente viene revocato (URL.revokeObjectURL),
// liberando la memoria invece di accumulare object URL per tutta la sessione.
const MAX_CACHED = 60
const _decryptedUrlCache = new Map<string, string>()

function _cachePut(url: string, objectUrl: string): void {
  _decryptedUrlCache.set(url, objectUrl)
  while (_decryptedUrlCache.size > MAX_CACHED) {
    const oldestKey = _decryptedUrlCache.keys().next().value as string | undefined
    if (oldestKey === undefined) break
    const oldest = _decryptedUrlCache.get(oldestKey)
    _decryptedUrlCache.delete(oldestKey)
    if (oldest) URL.revokeObjectURL(oldest)
  }
}

/** Revoca tutti i blob decifrati e svuota la cache (usare al logout/wipe). */
export function revokeAllDecryptedMedia(): void {
  for (const objectUrl of _decryptedUrlCache.values()) URL.revokeObjectURL(objectUrl)
  _decryptedUrlCache.clear()
}

/**
 * Scarica il ciphertext, ne verifica lo SHA-256 contro `expectedHash` (tag "x"),
 * lo decifra e restituisce un Blob col MIME originale. Lancia se l'hash non
 * combacia (file sostituito/corrotto) o se il decrypt fallisce. È la primitiva
 * usata sia dal rendering in-linea (object URL) sia dal download del Drive: così
 * il download NON deve fare `fetch()` su un blob: URL (bloccato da connect-src).
 */
export async function decryptMediaToBlob(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string
): Promise<Blob> {
  const res = await fetch(url, { referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(`Download media fallito: ${res.status}`)
  const ciphertext = await res.arrayBuffer()

  if (expectedHash) {
    const actual = await sha256Hex(ciphertext)
    if (actual !== expectedHash.toLowerCase()) {
      throw new Error('Integrità media non valida: il file non corrisponde all\'hash del messaggio')
    }
  }

  const key = await crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(keyHex)), 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(hexToBytes(nonceHex)) },
    key,
    ciphertext
  )
  return new Blob([plain], { type: mimeType || 'application/octet-stream' })
}

/**
 * Come decryptMediaToBlob ma restituisce un object URL locale (blob:) col MIME
 * originale, con cache LRU (per il rendering in-linea nelle bolle chat).
 */
export async function decryptMediaToObjectUrl(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string
): Promise<string> {
  const cached = _decryptedUrlCache.get(url)
  if (cached) return cached

  const objectUrl = URL.createObjectURL(await decryptMediaToBlob(url, keyHex, nonceHex, expectedHash, mimeType))
  _cachePut(url, objectUrl)
  return objectUrl
}
