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

export const MAX_MEDIA_BYTES = 100 * 1024 * 1024 // 100 MiB (allineato a MAX_BLOB_BYTES server e Android)
export const MAX_ATTACHMENT_BYTES = MAX_MEDIA_BYTES - 16 // tag AES-GCM da 16 byte

/** Errore sollevato quando un allegato supera il limite di dimensione consentito. */
export class AttachmentTooLargeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AttachmentTooLargeError'
  }
}

export interface EncryptedUpload {
  /** File da caricare al posto dell'originale (ciphertext, octet-stream). */
  encryptedFile: File
  /** Metadati da mettere nei tag del rumor kind:15. */
  meta: FileMeta
}

export interface DecryptedMediaEntry {
  url: string
  safeMime: string
  size: number
}

const VALID_MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i
const BIDI_AND_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u061C\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g
const UNSAFE_FS_CHARS_RE = /[:*?"<>|]/g
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_FILENAME_LEN = 120

const RISKY_EXTENSIONS = new Set([
  'exe', 'msi', 'msp', 'bat', 'cmd', 'com', 'scr', 'pif',
  'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'psm1',
  'hta', 'lnk', 'reg', 'inf', 'cpl', 'msc', 'dll', 'sys',
  'apk', 'aab', 'xapk', 'apks', 'dex', 'jar',
  'sh', 'bash', 'zsh', 'command',
  'dmg', 'pkg', 'app', 'appimage', 'deb', 'rpm',
  'iso', 'img', 'vhd', 'vhdx',
  'html', 'htm', 'xhtml', 'mhtml', 'svg', 'svgz',
  'docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm', 'chm',
])

const RISKY_MIMES = new Set([
  'application/vnd.android.package-archive',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-sh',
  'application/x-csh',
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-apple-diskimage',
  'application/x-executable',
  'application/x-dosexec',
  'application/hta',
  'application/java-archive',
  'application/vnd.ms-word.document.macroenabled.12',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.ms-powerpoint.presentation.macroenabled.12',
])

const FALLBACK_EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'application/json': 'json',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'text/html': 'html',
  'application/zip': 'zip',
  'application/x-7z-compressed': '7z',
  'application/gzip': 'gz',
  'application/x-tar': 'tar',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/epub+zip': 'epub',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/ogg': 'ogv',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

function fallbackExtForMime(mime?: string | null): string {
  const norm = normalizeAttachmentMime(mime)
  return FALLBACK_EXT_BY_MIME[norm] ?? 'bin'
}

/**
 * Normalizza un MIME dichiarato dall'OS/browser o dal mittente.
 * Preserva qualsiasi MIME sintatticamente valido (es. `.7z`, `.docx`, `.epub`),
 * e ripiega su `application/octet-stream` se assente, wildcard o malformato.
 */
export function normalizeAttachmentMime(declared: string | null | undefined): string {
  const norm = (declared ?? '').toLowerCase().split(';')[0].trim()
  if (!norm || norm === '*/*' || !VALID_MIME_RE.test(norm)) return OCTET
  return norm
}

/**
 * Classifica un MIME nella categoria di rendering della bolla usando SOLO
 * l'allowlist sicura di `safeBlobMime`: `image`/`audio`/`video` solo per tipi
 * non attivi; tutto il resto (PDF, SVG, HTML, archivi, Office, binari…) è `file`.
 */
export function classifyMediaType(mime: string | null | undefined): 'image' | 'audio' | 'video' | 'file' {
  const safe = safeBlobMime(mime ?? '')
  if (safe.startsWith('image/')) return 'image'
  if (safe.startsWith('audio/')) return 'audio'
  if (safe.startsWith('video/')) return 'video'
  return 'file'
}

/**
 * Sanitizza un nome file esterno o scelto localmente contro path traversal,
 * caratteri di controllo, BiDi/RTLO spoofing, dotfile, nomi riservati Windows
 * e lunghezze eccessive. Se vuoto, genera `attachment.<ext>` dal MIME.
 */
export function sanitizeAttachmentName(raw: string | null | undefined, fallbackMime?: string): string {
  const lastSegment = (raw ?? '').split(/[\\/]/).pop() ?? ''
  let cleaned = lastSegment
    .replace(BIDI_AND_CONTROL_RE, '')
    .replace(UNSAFE_FS_CHARS_RE, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
    .replace(/[. ]+$/, '')
    .trim()

  if (!cleaned) {
    return `attachment.${fallbackExtForMime(fallbackMime)}`
  }

  if (cleaned.length > MAX_FILENAME_LEN) {
    const dot = cleaned.lastIndexOf('.')
    if (dot > 0 && cleaned.length - dot - 1 <= 12) {
      const ext = cleaned.slice(dot)
      const base = cleaned.slice(0, MAX_FILENAME_LEN - ext.length).trimEnd()
      cleaned = `${base || 'attachment'}${ext}`
    } else {
      cleaned = cleaned.slice(0, MAX_FILENAME_LEN).trimEnd()
    }
    cleaned = cleaned.replace(/[. ]+$/, '').trim()
  }

  if (!cleaned) {
    return `attachment.${fallbackExtForMime(fallbackMime)}`
  }

  const firstDot = cleaned.indexOf('.')
  const stem = (firstDot > 0 ? cleaned.slice(0, firstDot) : cleaned).trimEnd()
  if (WINDOWS_RESERVED_RE.test(stem)) {
    cleaned = `_${cleaned}`
  }

  return cleaned || `attachment.${fallbackExtForMime(fallbackMime)}`
}

/**
 * Vero se l'estensione finale (dopo sanitizzazione) o il MIME normalizzato
 * appartengono a formati eseguibili, script, documenti attivi o con macro.
 */
export function isRiskyAttachmentExtension(fileName?: string | null, mime?: string | null): boolean {
  const sanitized = sanitizeAttachmentName(fileName, mime ?? undefined)
  const dot = sanitized.lastIndexOf('.')
  if (dot > 0 && dot < sanitized.length - 1) {
    const ext = sanitized.slice(dot + 1).toLowerCase()
    if (RISKY_EXTENSIONS.has(ext)) return true
  }
  return RISKY_MIMES.has(normalizeAttachmentMime(mime))
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function extensionBadgeOf(fileName?: string | null, mime?: string | null): string {
  const name = (fileName ?? '').trim()
  const dot = name.lastIndexOf('.')
  if (dot > 0 && dot < name.length - 1) {
    const ext = name.slice(dot + 1).replace(/[^a-z0-9]/gi, '').toUpperCase()
    if (ext.length >= 1 && ext.length <= 5) return ext
  }
  return fallbackExtForMime(mime).toUpperCase().slice(0, 5)
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return bytesToHex(new Uint8Array(digest))
}

/**
 * Dimensioni "<w>x<h>" di un'immagine, o undefined se non è un'immagine raster
 * sicura o la decodifica fallisce. Best-effort: usato solo per riservare lo
 * spazio nella bolla (niente layout shift), mai per logica di sicurezza.
 */
async function imageDim(file: File, normMime: string): Promise<string | undefined> {
  if (classifyMediaType(normMime) !== 'image') return undefined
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
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentTooLargeError(t('chat.input.tooLarge'))
  }
  const fileType = normalizeAttachmentMime(file.type)
  const fileName = sanitizeAttachmentName(file.name, fileType)
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  let plain: ArrayBuffer | null = await file.arrayBuffer()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain)
  plain = null
  // F-67 (gemello web): l'hex per il meta si estrae PRIMA di azzerare, e si
  // azzera DOPO l'encrypt, perché l'implementazione di WebCrypto non garantisce
  // che importKey copi l'array subito (su Node lo tiene vivo fino all'uso).
  const keyHex = bytesToHex(keyBytes)
  keyBytes.fill(0)

  const hash = await sha256Hex(ciphertext)
  const dim = await imageDim(file, fileType)
  // Nome/tipo neutri: il nome file originale è un metadato che non deve
  // raggiungere il server di upload.
  const encryptedFile = new File([ciphertext], 'file.bin', { type: OCTET })

  return {
    encryptedFile,
    meta: {
      fileType,
      fileName,
      encryptionAlgorithm: 'aes-gcm',
      decryptionKey: keyHex,
      decryptionNonce: bytesToHex(nonce),
      hash,
      size: file.size >= 0 ? file.size : undefined,
      dim,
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
const _decryptedUrlCache = new Map<string, DecryptedMediaEntry>()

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

function _cachePut(cacheKey: string, entry: DecryptedMediaEntry): void {
  _decryptedUrlCache.set(cacheKey, entry)
  while (_decryptedUrlCache.size > MAX_CACHED) {
    const oldestKey = _decryptedUrlCache.keys().next().value as string | undefined
    if (oldestKey === undefined) break
    const oldest = _decryptedUrlCache.get(oldestKey)
    _decryptedUrlCache.delete(oldestKey)
    if (oldest) URL.revokeObjectURL(oldest.url)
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
  return _decryptedUrlCache.get(_cacheKey(url, keyHex, nonceHex, expectedHash, mimeType))?.url ?? null
}

/** Revoca eventuali blob decifrati associati a uno specifico URL (delete / NIP-40). */
export function revokeDecryptedMediaUrl(url: string): void {
  for (const [key, entry] of _decryptedUrlCache.entries()) {
    if (key === url || key.startsWith(`${url}|`)) {
      URL.revokeObjectURL(entry.url)
      _decryptedUrlCache.delete(key)
    }
  }
}

/** Revoca tutti i blob decifrati e svuota la cache (usare al logout/wipe). */
export function revokeAllDecryptedMedia(): void {
  for (const entry of _decryptedUrlCache.values()) URL.revokeObjectURL(entry.url)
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
const KEY_HEX_RE = /^[0-9a-f]{64}$/i
const NONCE_HEX_RE = /^[0-9a-f]{24}$/i

async function readResponseBounded(res: Response, maxBytes: number): Promise<ArrayBuffer> {
  const rawLen = res.headers?.get?.('content-length')?.trim()
  if (rawLen && /^\d+$/.test(rawLen) && Number(rawLen) > maxBytes) {
    throw new AttachmentTooLargeError(t('media.error.tooLarge'))
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new AttachmentTooLargeError(t('media.error.tooLarge'))
      }
      chunks.push(value)
    }
    if (chunks.length === 1) {
      const only = chunks[0]
      chunks.length = 0
      if (only.byteOffset === 0 && only.byteLength === only.buffer.byteLength) {
        return only.buffer as ArrayBuffer
      }
      return only.slice().buffer as ArrayBuffer
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    chunks.length = 0
    return merged.buffer
  }
  const buf = await res.arrayBuffer()
  if (buf.byteLength > maxBytes) {
    throw new AttachmentTooLargeError(t('media.error.tooLarge'))
  }
  return buf
}

export type FallbackUrlsInput = string[] | (() => Promise<string[]>)

const HEX64_HASH_RE = /^[0-9a-f]{64}$/i

async function fetchCiphertextWithFallback(
  primaryUrl: string,
  expectedHash: string,
  fallbackUrls?: FallbackUrlsInput,
): Promise<ArrayBuffer> {
  const tryFetch = async (target: string): Promise<ArrayBuffer> => {
    let parsed: URL
    try {
      parsed = new URL(target)
    } catch {
      throw new Error(t('media.error.downloadFailed', { status: 0 }))
    }
    if (parsed.protocol !== 'https:') {
      throw new Error(t('media.error.downloadFailed', { status: 0 }))
    }
    const res = await fetch(target, { referrerPolicy: 'no-referrer' })
    if (!res.ok) throw new MediaDownloadError(res.status, t('media.error.downloadFailed', { status: res.status }))
    return readResponseBounded(res, MAX_MEDIA_BYTES)
  }

  let primaryErr: unknown
  try {
    return await tryFetch(primaryUrl)
  } catch (err) {
    primaryErr = err
  }

  const cleanHash = expectedHash.trim().toLowerCase()
  if (!fallbackUrls || !HEX64_HASH_RE.test(cleanHash)) throw primaryErr

  const candidates = typeof fallbackUrls === 'function'
    ? await fallbackUrls().catch(() => [])
    : fallbackUrls

  const seen = new Set<string>([primaryUrl.trim()])
  for (const candidate of candidates) {
    const trimmed = candidate.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    try {
      const buf = await tryFetch(trimmed)
      const actual = await sha256Hex(buf)
      if (actual === cleanHash) return buf
    } catch {
      // Try next mirror candidate.
    }
  }
  throw primaryErr
}

export async function decryptMediaToBlob(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string,
  fallbackUrls?: FallbackUrlsInput,
): Promise<Blob> {
  if (!KEY_HEX_RE.test(keyHex) || !NONCE_HEX_RE.test(nonceHex)) {
    throw new Error(t('media.error.invalidKey'))
  }
  let ciphertext: ArrayBuffer | null = await fetchCiphertextWithFallback(url, expectedHash, fallbackUrls)

  if (expectedHash) {
    const actual = await sha256Hex(ciphertext)
    if (actual !== expectedHash.toLowerCase()) {
      ciphertext = null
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
  ciphertext = null
  // F-67 (gemello web): dopo il decrypt, per lo stesso motivo dell'encrypt.
  keyBytes.fill(0)
  let safeType = safeBlobMime(mimeType)
  if (safeType.startsWith('image/') && startsAsMarkup(new Uint8Array(plain))) safeType = OCTET
  return new Blob([plain], { type: safeType })
}

/**
 * Decifra un media e restituisce l'object URL insieme al MIME sanitizzato
 * effettivo (dopo sniff anti-markup) e alla dimensione reale in byte.
 */
export async function decryptMediaForDisplay(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string,
  fallbackUrls?: FallbackUrlsInput,
): Promise<DecryptedMediaEntry> {
  const cacheKey = _cacheKey(url, keyHex, nonceHex, expectedHash, mimeType)
  const cached = _decryptedUrlCache.get(cacheKey)
  if (cached) return cached

  const blob = await decryptMediaToBlob(url, keyHex, nonceHex, expectedHash, mimeType, fallbackUrls)
  const entry: DecryptedMediaEntry = {
    url: URL.createObjectURL(blob),
    safeMime: blob.type || OCTET,
    size: blob.size,
  }
  _cachePut(cacheKey, entry)
  return entry
}

/**
 * Come decryptMediaToBlob ma restituisce un object URL locale (blob:) col MIME
 * sanitizzato, con cache LRU (per il rendering in-linea nelle bolle chat).
 */
export async function decryptMediaToObjectUrl(
  url: string,
  keyHex: string,
  nonceHex: string,
  expectedHash: string,
  mimeType: string,
  fallbackUrls?: FallbackUrlsInput,
): Promise<string> {
  return (await decryptMediaForDisplay(url, keyHex, nonceHex, expectedHash, mimeType, fallbackUrls)).url
}
