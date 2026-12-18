// Media E2EE (NIP-17 kind:15), cifratura del file PRIMA dell'upload NIP-96.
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

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { FileMeta } from '../nostr/nip17'
import { t } from '../../i18n'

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
  // F-67 (gemello web): l'hex per il meta si estrae PRIMA di azzerare, e si
  // azzera DOPO l'encrypt, perché l'implementazione di WebCrypto non garantisce
  // che importKey copi l'array subito (su Node lo tiene vivo fino all'uso).
  const keyHex = bytesToHex(keyBytes)
  keyBytes.fill(0)

  // Nome/tipo neutri: il nome file originale è un metadato che non deve
  // raggiungere il server di upload.
  const encryptedFile = new File([ciphertext], 'file.bin', { type: 'application/octet-stream' })

  return {
    encryptedFile,
    meta: {
      fileType: file.type || 'application/octet-stream',
      encryptionAlgorithm: 'aes-gcm',
      decryptionKey: keyHex,
      decryptionNonce: bytesToHex(nonce),
      hash: await sha256Hex(ciphertext),
      size: file.size || undefined,
      dim: await imageDim(file),
    },
  }
}

// Cache LRU degli object URL già decifrati.
//
// FL-21 (audit 2026-09-21): la chiave è il TUPLO COMPLETO — url, chiave, nonce,
// hash, mime — e non il solo url. Con la chiave ridotta all'url, una cache hit
// restituiva il contenuto decifrato SENZA guardare chiave/nonce/hash del
// messaggio: bastava che due messaggi nominassero lo stesso url perché il secondo
// ricevesse il contenuto del primo, e il fallimento di decifratura (chiave
// sbagliata, ciphertext sostituito) sparisse dietro una hit. Gli url del Blossom
// sono content-addressed, quindi il caso peggiore era limitato, ma una cache che
// scavalca i parametri di sicurezza non è una cache: è un modo per non applicarli.
//
// Evita di ri-scaricare e ri-decifrare a ogni re-render della bolla. Bounded:
// oltre MAX_CACHED il blob meno recente viene revocato (URL.revokeObjectURL),
// liberando la memoria invece di accumulare object URL per tutta la sessione.
const MAX_CACHED = 60
const _decryptedUrlCache = new Map<string, string>()

/** Chiave della cache: tutto ciò che decide COSA si vede, non solo da dove arriva. */
function _cacheKey(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string
): string {
  return `${url}|${keyHex}|${nonceHex}|${expectedHash}|${mimeType}`
}

function _cachePut(cacheKey: string, objectUrl: string): void {
  _decryptedUrlCache.set(cacheKey, objectUrl)
  while (_decryptedUrlCache.size > MAX_CACHED) {
    const oldestKey = _decryptedUrlCache.keys().next().value as string | undefined
    if (oldestKey === undefined) break
    const oldest = _decryptedUrlCache.get(oldestKey)
    _decryptedUrlCache.delete(oldestKey)
    if (oldest) URL.revokeObjectURL(oldest)
  }
}

// Object URL già decifrato per QUESTO media, SENZA scaricare/decifrare nulla:
// ritorna il blob: dalla cache se presente, altrimenti null. Usato per la
// thumbnail in sidebar solo sui media già visti (nessun fetch → nessun IP leak).
//
// FL-21: servono anche chiave, nonce, hash e mime, non solo l'url. Chi non li ha
// non può chiedere la thumbnail — ed è corretto: senza sapere con quale chiave è
// stato decifrato quel contenuto, "è lo stesso media" è un'assunzione.
export function getCachedDecryptedMediaUrl(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string
): string | null {
  return _decryptedUrlCache.get(_cacheKey(url, keyHex, nonceHex, expectedHash, mimeType)) ?? null
}

/** Revoca tutti i blob decifrati e svuota la cache (usare al logout/wipe). */
export function revokeAllDecryptedMedia(): void {
  for (const objectUrl of _decryptedUrlCache.values()) URL.revokeObjectURL(objectUrl)
  _decryptedUrlCache.clear()
}

// Il `file-type` del media sta nei tag del rumor kind:15, che è UNSIGNED dentro
// il gift wrap NIP-59: NIP-44/NIP-17 danno confidenzialità + auth del wrapper,
// NON integrità delle affermazioni del mittente. Quindi il MIME dichiarato è
// input dell'attaccante. Se il blob lo eredita, un file text/html o image/svg+xml
// aperto come documento top-level esegue script con l'origine Flectos (stored
// XSS: potrebbe leggere DB-key/nsec). Difesa alla sorgente: il Blob riceve solo
// un MIME da allowlist; tutto il resto (svg, html, xml, js…) diventa
// application/octet-stream, inerte, il browser lo scarica invece di renderizzarlo.
const RASTER_IMAGE = new Set(['png', 'jpeg', 'webp', 'gif', 'avif', 'bmp'])
const SAFE_AUDIO = new Set(['mpeg', 'mp4', 'ogg', 'webm', 'wav', 'x-wav', 'aac', 'flac', '3gpp', 'x-m4a'])
const SAFE_VIDEO = new Set(['mp4', 'webm', 'ogg', 'quicktime', '3gpp', 'x-matroska'])
const OCTET = 'application/octet-stream'

// Riduce un MIME dichiarato al più vicino tipo NON attivo consentito. Puro,
// esportato per i test. Nota: image/svg+xml NON è in RASTER_IMAGE → octet-stream.
export function safeBlobMime(declared: string): string {
  const norm = (declared || '').toLowerCase().split(';')[0].trim()
  const slash = norm.indexOf('/')
  if (slash < 0) return OCTET
  const type = norm.slice(0, slash)
  const sub = norm.slice(slash + 1)
  if (type === 'image') return RASTER_IMAGE.has(sub) ? `image/${sub}` : OCTET
  if (type === 'audio') return SAFE_AUDIO.has(sub) ? `audio/${sub}` : OCTET
  if (type === 'video') return SAFE_VIDEO.has(sub) ? `video/${sub}` : OCTET
  // Tipi non-media: solo pochi noti-innocui (scaricati, mai renderizzati inline).
  if (norm === 'application/pdf' || norm === 'text/plain') return norm
  return OCTET
}

// Sniff difesa-in-profondità: se il MIME sanitizzato dice "immagine" ma il
// plaintext inizia come markup ('<', dopo BOM/whitespace), NON è un raster, è
// un potenziale documento attivo mascherato (es. dichiarato image/png con corpo
// <svg>/<html>). Declassa a octet-stream così non finisce mai in un <img>.
function startsAsMarkup(bytes: Uint8Array): boolean {
  let i = 0
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3 // BOM UTF-8
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++
  return bytes[i] === 0x3c // '<'
}

/** Errore di download HTTP con status preservato per distinguere 404/410 definitivi da errori transitori. */
export class MediaDownloadError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'MediaDownloadError'
    this.status = status
  }
}

export function isMediaDefinitelyGoneError(err: unknown): boolean {
  return err instanceof MediaDownloadError && (err.status === 404 || err.status === 410)
}

export type MediaAvailability = 'exists' | 'missing' | 'unknown'

const PROBE_TIMEOUT_MS = 4_000

/**
 * Verifica leggera (HEAD, zero body, no-referrer, no-store) se un blob media
 * esiste ancora sul server. Restituisce 'missing' SOLO su assenza definitiva
 * (URL non https, HTTP 404 o 410); errori di rete/offline/CORS/405/5xx danno
 * 'unknown' cosi' la galleria non nasconde mai media validi quando sei offline.
 */
export async function probeMediaExists(
  url: string,
  parentSignal?: AbortSignal,
): Promise<MediaAvailability> {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return 'missing'
  } catch {
    return 'missing'
  }
  const ac = new AbortController()
  const onParentAbort = () => ac.abort()
  if (parentSignal) {
    if (parentSignal.aborted) return 'unknown'
    parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }
  const timer = setTimeout(() => ac.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: ac.signal,
    })
    if (res.ok) return 'exists'
    if (res.status === 404 || res.status === 410) return 'missing'
    return 'unknown'
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onParentAbort)
  }
}

/**
 * Scarica il ciphertext, ne verifica lo SHA-256 contro `expectedHash` (tag "x"),
 * lo decifra e restituisce un Blob con un MIME SANITIZZATO (vedi safeBlobMime:
 * mai un tipo documento-attivo dal mittente). Lancia se l'hash non combacia
 * (file sostituito/corrotto) o se il decrypt fallisce. È la primitiva usata sia
 * dal rendering in-linea (object URL) sia dal download del Drive: così il
 * download NON deve fare `fetch()` su un blob: URL (bloccato da connect-src).
 */
export async function decryptMediaToBlob(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string
): Promise<Blob> {
  const res = await fetch(url, { referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new MediaDownloadError(res.status, t('media.error.downloadFailed', { status: res.status }))
  const ciphertext = await res.arrayBuffer()

  if (expectedHash) {
    const actual = await sha256Hex(ciphertext)
    if (actual !== expectedHash.toLowerCase()) {
      throw new Error(t('media.error.integrityFailed'))
    }
  }

  const keyBytes = new Uint8Array(hexToBytes(keyHex))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(hexToBytes(nonceHex)) },
    key,
    ciphertext
  )
  // F-67 (gemello web): dopo il decrypt, per lo stesso motivo dell'encrypt.
  keyBytes.fill(0)
  let safeType = safeBlobMime(mimeType)
  if (safeType.startsWith('image/') && startsAsMarkup(new Uint8Array(plain))) safeType = OCTET
  return new Blob([plain], { type: safeType })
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
  const cacheKey = _cacheKey(url, keyHex, nonceHex, expectedHash, mimeType)
  const cached = _decryptedUrlCache.get(cacheKey)
  if (cached) return cached

  const objectUrl = URL.createObjectURL(await decryptMediaToBlob(url, keyHex, nonceHex, expectedHash, mimeType))
  _cachePut(cacheKey, objectUrl)
  return objectUrl
}
