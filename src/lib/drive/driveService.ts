// Orchestrazione del Drive: cifra/carica/scarica/elimina file su Blossom e
// sincronizza il manifest (blob cifrato + puntatore NIP-78). Consumer di Blossom,
// zero server nuovo. Spec: design interno Fase Drive §3.
//
// I file grandi sono spezzati in chunk (< cap per-blob del server): si supera il
// limite body di Cloudflare e la memoria resta a ~un chunk. Cross-device richiede
// la stessa DB-key (login seed-derived), come il backup. Tutti i blob (chunk +
// manifest) stanno sul server corrente.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { encryptBytes, decryptBytes, generateFileKey, exportKeyB64, importKeyB64 } from '../crypto/blobCrypto'
import { decryptMediaToBlob, safeBlobMime } from '../media/mediaCrypto'
import {
  encryptManifest, decryptManifest, validateManifest, type DriveManifest, type DriveEntry, type DriveChunk,
} from './manifest'
import { publishDrivePointer, fetchDrivePointerEx, type ManifestRef } from './pointer'
import { resolveDriveDbKey, driveKeyAvailable, convergeOnCurrentPointer } from './driveDbKey'
import { t } from '../../i18n'

// Cap per file INTERO. Il file viene spezzato in chunk (< cap per-blob del server),
// così si supera il limite body di Cloudflare e la memoria resta limitata a un chunk.
export const MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024 // 10 GiB

// Dimensione del chunk in PLAINTEXT. Il ciphertext è +28 byte (IV+tag), quindi
// deve restare comodamente sotto MAX_BLOB_BYTES del server (100 MiB). 32 MiB tiene
// il picco di memoria (plaintext+ciphertext ≈ 64 MiB) gestibile anche su mobile.
export const CHUNK_SIZE = 32 * 1024 * 1024
const MANIFEST_TYPE = 'application/vnd.flectos.drive-manifest'

export function driveServer(): string {
  return useSettingsStore.getState().blossomServer
}

/** Drive utilizzabile? La DB-key canonica è risolta dall'escrow (driveDbKey):
 *  disponibili i login locali con privkey e i login remoti (signer + escrow). */
export function driveAvailable(): boolean {
  return driveKeyAvailable()
}

// --- manifest ---------------------------------------------------------------

// Esito del caricamento del manifest. Distinguere i motivi è CRITICO: un manifest
// "irraggiungibile/non valido" NON deve essere trattato come "vuoto", altrimenti un
// upload successivo sovrascriverebbe il puntatore ai file reali (perdita dati).
export type ManifestLoad =
  | { ok: true; manifest: DriveManifest; sha: string; prevSha?: string; rolledBack?: boolean }
  | { ok: false; reason: 'no-key' | 'no-pointer' | 'unreachable' | 'invalid' }

// Scarica+decifra+valida un singolo blob manifest. Separa 'unreachable' (blob
// assente/rete) da 'invalid' (decifratura o validazione fallite).
async function tryLoadBlob(ref: ManifestRef, key: CryptoKey): Promise<
  { ok: true; manifest: DriveManifest } | { ok: false; reason: 'unreachable' | 'invalid' }
> {
  let res: Response
  try {
    res = await fetch(`${ref.server.replace(/\/+$/, '')}/${ref.sha256}`)
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
  if (!res.ok) return { ok: false, reason: 'unreachable' }
  try {
    const m = validateManifest(await decryptManifest(new Uint8Array(await res.arrayBuffer()), key))
    return m ? { ok: true, manifest: m } : { ok: false, reason: 'invalid' }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

export async function loadManifest(): Promise<ManifestLoad> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  // DB-key CANONICA (escrow-first, tutti i login): non la getDbKey() at-rest, che
  // diverge tra metodi di login (vedi driveDbKey.ts).
  const key = await resolveDriveDbKey()
  if (!publicKey || !key) return { ok: false, reason: 'no-key' }
  const pf = await fetchDrivePointerEx(publicKey, loginMethod)
  if (pf.status === 'absent') { console.warn('[drive] manifest: nessun puntatore (drive nuovo)'); return { ok: false, reason: 'no-pointer' } }
  if (pf.status === 'offline') { console.warn('[drive] manifest: relay non raggiungibili'); return { ok: false, reason: 'unreachable' } }
  // L4: puntatore presente ma illeggibile → NON è un drive vuoto (rischio clobber): read-only.
  if (pf.status === 'unreadable') { console.warn('[drive] manifest: puntatore presente ma non decifrabile/valido'); return { ok: false, reason: 'invalid' } }

  const ptr = pf.pointer
  const cur = await tryLoadBlob({ sha256: ptr.sha256, server: ptr.server }, key)
  if (cur.ok) return { ok: true, manifest: cur.manifest, sha: ptr.sha256, prevSha: ptr.prev?.sha256 }

  // L2: manifest corrente illeggibile → prova il precedente (rollback autonomo).
  if (ptr.prev) {
    const prev = await tryLoadBlob(ptr.prev, key)
    if (prev.ok) {
      console.warn('[drive] manifest corrente illeggibile: rollback automatico al precedente')
      return { ok: true, manifest: prev.manifest, sha: ptr.prev.sha256, rolledBack: true }
    }
  }

  // L3 (convergenza, regola 4): il puntatore corrente è autorevole. Prova le
  // chiavi candidate (HKDF se login locale, blob at-rest, escrow) sul blob
  // corrente e adotta la vincente, ripubblicandola come escrow. È così che un
  // Drive scritto con un metodo di login diverso torna leggibile e converge su
  // UNA chiave, senza perdere il manifest corrente.
  const conv = await convergeOnCurrentPointer(publicKey, loginMethod)
  if (conv && conv.manifest) {
    console.warn('[drive] manifest decifrato con chiave candidata: convergenza escrow completata')
    return { ok: true, manifest: conv.manifest, sha: ptr.sha256 }
  }

  console.warn(`[drive] manifest non caricabile (${cur.reason})`)
  return { ok: false, reason: cur.reason }
}

/** Compat: manifest o null (per usi che non hanno bisogno del motivo, es. usage). */
export async function fetchManifest(): Promise<{ manifest: DriveManifest; sha: string } | null> {
  const r = await loadManifest()
  return r.ok ? { manifest: r.manifest, sha: r.sha } : null
}

// Rilegge dal server il blob appena caricato e lo decifra/valida: garanzia
// read-after-write. Se fallisce, il chiamante NON deve pubblicare il puntatore.
async function verifyManifestReadable(server: string, sha: string, key: CryptoKey): Promise<void> {
  const res = await fetch(`${server.replace(/\/+$/, '')}/${sha}`)
  if (!res.ok) throw new Error(t('drive.error.manifestUnreadable', { status: res.status }))
  const m = validateManifest(await decryptManifest(new Uint8Array(await res.arrayBuffer()), key))
  if (!m) throw new Error(t('drive.error.manifestVerifyFailed'))
}

/**
 * Cifra+carica il manifest, VERIFICA che sia rileggibile (L1: read-after-write) e
 * solo allora pubblica il puntatore (con `prev` = manifest precedente, per il
 * rollback autonomo). Ritorna il nuovo sha. Se la verifica fallisce lancia PRIMA
 * di toccare il puntatore → il Drive resta sul manifest precedente (mai brick).
 */
export async function putManifest(m: DriveManifest, prev?: ManifestRef): Promise<string> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  // Scrive SEMPRE con la chiave canonica (escrow): è l'unica che ogni metodo di
  // login può risolvere, quindi il manifest resta leggibile cross-device/cross-login.
  const key = await resolveDriveDbKey()
  if (!publicKey || !key) throw new Error(t('drive.error.keyMissing'))
  const server = driveServer()
  const bytes = await encryptManifest(m, key)
  const sha = bytesToHex(sha256(bytes))
  const file = new File([bytes as BlobPart], 'drive-manifest', { type: MANIFEST_TYPE })
  await uploadBlobBlossom(file, server, loginMethod)
  await verifyManifestReadable(server, sha, key) // L1
  await publishDrivePointer(publicKey, { sha256: sha, server, prev }, loginMethod)
  return sha
}

/** Ripubblica SOLO il puntatore (nessun upload): usato dal self-heal del rollback. */
export async function repointManifest(ref: ManifestRef, prev?: ManifestRef): Promise<void> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  await publishDrivePointer(publicKey, { sha256: ref.sha256, server: ref.server, prev }, loginMethod)
}

// --- file (chunked) ---------------------------------------------------------

export interface UploadedFile { size: number; key: string; mime: string; name: string; chunks: DriveChunk[] }

// Chunk caricati in parallelo con concorrenza limitata: bilancia velocità e
// memoria (al più UPLOAD_CONCURRENCY chunk in RAM = ~conc × 2 × CHUNK_SIZE).
const UPLOAD_CONCURRENCY = 3

/**
 * Cifra (chiave per-file) e carica un file spezzandolo in chunk, con un pool di
 * worker (concorrenza limitata). Ogni worker legge il suo pezzo via File.slice()
 * appena prima di caricarlo → memoria contenuta anche per file da GB. onProgress
 * riporta (chunk fatti, totale); in caso di errore allega all'eccezione i chunk
 * già caricati come `uploadedChunks` per il GC dello store.
 */
export async function uploadFileBlob(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<UploadedFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error('file_too_large')
  const { loginMethod } = useAuthStore.getState()
  const server = driveServer()
  const fileKey = await generateFileKey()
  const total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE))
  const chunks: DriveChunk[] = new Array(total) // riempito per indice → ordine preservato
  const uploadedShas: string[] = []
  let done = 0
  let next = 0
  let aborted = false
  onProgress?.(0, total)

  async function worker() {
    while (!aborted) {
      const i = next++
      if (i >= total) return
      try {
        const slice = file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
        const ct = await encryptBytes(new Uint8Array(await slice.arrayBuffer()), fileKey)
        const sha = bytesToHex(sha256(ct))
        await uploadBlobBlossom(new File([ct as BlobPart], 'blob', { type: 'application/octet-stream' }), server, loginMethod)
        chunks[i] = { sha256: sha, size: ct.length }
        uploadedShas.push(sha)
        onProgress?.(++done, total)
      } catch (e) {
        aborted = true
        throw e
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, total) }, () => worker()))
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    ;(err as { uploadedChunks?: string[] }).uploadedChunks = uploadedShas
    throw err
  }
  return {
    size: file.size,
    key: await exportKeyB64(fileKey),
    mime: file.type || 'application/octet-stream',
    name: file.name,
    chunks,
  }
}

async function fetchDecryptChunk(server: string, sha: string, key: CryptoKey): Promise<Uint8Array> {
  const res = await fetch(`${server.replace(/\/+$/, '')}/${sha}`)
  if (!res.ok) throw new Error(t('drive.error.downloadFailed'))
  return decryptBytes(new Uint8Array(await res.arrayBuffer()), key)
}

/**
 * Scarica e decifra una lista di chunk (server + chiave espliciti) ricomponendoli
 * in un Blob. Ogni chunk decifrato è copiato in un Blob (browser storage) e
 * rilasciato dall'heap JS → memoria limitata. Riusato dal Drive e dalla share.
 */
export async function downloadChunks(
  chunks: DriveChunk[], keyB64: string, mime: string, server: string,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const key = await importKeyB64(keyB64)
  const parts: BlobPart[] = []
  onProgress?.(0, chunks.length)
  for (let i = 0; i < chunks.length; i++) {
    parts.push(new Blob([(await fetchDecryptChunk(server, chunks[i].sha256, key)) as BlobPart]))
    onProgress?.(i + 1, chunks.length)
  }
  // MIME sanitizzato (XSS #2): `mime` viene dal ShareDescriptor / manifest, non
  // fidato. Il preview di Drive-share (SharePage) renderizza questo blob → un
  // type svg/html sarebbe un documento attivo. safeBlobMime lo riduce a inerte.
  return new Blob(parts, { type: safeBlobMime(mime) })
}

// Sink minimale: compatibile sia con WritableStream<Uint8Array> sia con il
// FileSystemWritableFileStream della File System Access API.
type ChunkSink = { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } }

/** Streaming su disco di una lista di chunk (server + chiave espliciti). */
export async function streamChunks(
  chunks: DriveChunk[], keyB64: string, server: string, writable: ChunkSink,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const key = await importKeyB64(keyB64)
  const writer = writable.getWriter()
  onProgress?.(0, chunks.length)
  try {
    for (let i = 0; i < chunks.length; i++) {
      await writer.write(await fetchDecryptChunk(server, chunks[i].sha256, key))
      onProgress?.(i + 1, chunks.length)
    }
  } finally {
    await writer.close()
  }
}

/**
 * Scarica e decifra un allegato chat (blob singolo su Blossom, formato mediaCrypto).
 * Con chiave+nonce verifica l'integrità (SHA-256 == chat.sha256) e decifra; senza
 * (blob in chiaro, gruppi legacy) scarica direttamente.
 */
async function downloadChatEntry(entry: DriveEntry): Promise<Blob> {
  const c = entry.chat
  if (!c) throw new Error('entry senza riferimento chat')
  // `url` è autoritativo (plaintext NIP-96); per le entry E2EE storiche senza url
  // si ricostruisce dall'indirizzo content-addressed su Blossom.
  const url = c.url || `${c.server.replace(/\/+$/, '')}/${c.sha256}`
  if (c.key && c.nonce) {
    // Decifra direttamente in un Blob: NIENTE fetch() su un blob: URL (che
    // connect-src bloccherebbe → l'anteprima/il download degli allegati falliva).
    return decryptMediaToBlob(url, c.key, c.nonce, c.sha256, entry.mime)
  }
  // Allegato in chiaro (gruppi legacy): download diretto, nessuna decifratura.
  const res = await fetch(url)
  if (!res.ok) throw new Error(t('drive.error.downloadFailed'))
  return res.blob()
}

/** Scarica e decifra un file del Drive (chunk) o un allegato chat (blob singolo). */
export function downloadFileBlob(entry: DriveEntry, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  if (entry.chat) { onProgress?.(1, 1); return downloadChatEntry(entry) }
  return downloadChunks(entry.chunks, entry.key, entry.mime, driveServer(), onProgress)
}

/** Streaming su disco di un file del Drive (File System Access API). Adatto a decine di GB. */
export async function streamFileToWritable(entry: DriveEntry, writable: ChunkSink, onProgress?: (done: number, total: number) => void): Promise<void> {
  // Allegato chat = blob singolo (piccolo): niente streaming a chunk, scrivi e chiudi.
  if (entry.chat) {
    const blob = await downloadChatEntry(entry)
    const writer = writable.getWriter()
    onProgress?.(0, 1)
    try {
      await writer.write(new Uint8Array(await blob.arrayBuffer()))
      onProgress?.(1, 1)
    } finally {
      await writer.close()
    }
    return
  }
  return streamChunks(entry.chunks, entry.key, driveServer(), writable, onProgress)
}

/** Elimina un blob dal server (best-effort). Usato per chunk e manifest. */
export async function deleteFileBlob(sha256Hex: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha256Hex, driveServer(), loginMethod).catch(() => {})
}
