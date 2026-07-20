// Orchestrazione del Drive: cifra/carica/scarica/elimina file su Blossom e
// sincronizza il manifest (blob cifrato + puntatore NIP-78). Consumer di Blossom,
// zero server nuovo. Spec: design interno Fase Drive §3.
//
// I file grandi sono spezzati in chunk (< cap per-blob del server): si supera il
// limite body di Cloudflare e la memoria resta a ~un chunk. Cross-device richiede
// la stessa DB-key (login seed-derived), come il backup. Tutti i blob (chunk +
// manifest) stanno sul server corrente.

import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { getDbKey } from '../crypto/keys'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { encryptBytes, decryptBytes, generateFileKey, exportKeyB64, importKeyB64 } from '../crypto/blobCrypto'
import {
  encryptManifest, decryptManifest, validateManifest, type DriveManifest, type DriveEntry, type DriveChunk,
} from './manifest'
import { publishDrivePointer, fetchDrivePointer } from './pointer'

// Cap per file INTERO. Il file viene spezzato in chunk (< cap per-blob del server),
// così si supera il limite body di Cloudflare e la memoria resta limitata a un chunk.
export const MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024 // 10 GiB

// Dimensione del chunk in PLAINTEXT. Il ciphertext è +28 byte (IV+tag), quindi
// deve restare comodamente sotto MAX_BLOB_BYTES del server (100 MiB). 32 MiB tiene
// il picco di memoria (plaintext+ciphertext ≈ 64 MiB) gestibile anche su mobile.
export const CHUNK_SIZE = 32 * 1024 * 1024
const MANIFEST_TYPE = 'application/vnd.flectos.drive-manifest'

function driveServer(): string {
  return useSettingsStore.getState().blossomServer
}

/** Drive utilizzabile? Serve una DB-key (per cifrare manifest e leggere i file). */
export function driveAvailable(): boolean {
  return getDbKey() !== null
}

// --- manifest ---------------------------------------------------------------

export async function fetchManifest(): Promise<{ manifest: DriveManifest; sha: string } | null> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  const key = getDbKey()
  if (!publicKey || !key) return null
  const ptr = await fetchDrivePointer(publicKey, loginMethod)
  if (!ptr) return null
  const res = await fetch(`${ptr.server.replace(/\/+$/, '')}/${ptr.sha256}`)
  if (!res.ok) return null
  try {
    const m = validateManifest(await decryptManifest(new Uint8Array(await res.arrayBuffer()), key))
    return m ? { manifest: m, sha: ptr.sha256 } : null
  } catch {
    return null
  }
}

/** Cifra+carica il manifest e pubblica il puntatore. Ritorna il nuovo sha. */
export async function putManifest(m: DriveManifest): Promise<string> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  const key = getDbKey()
  if (!publicKey || !key) throw new Error('Drive non disponibile: chiave assente.')
  const bytes = await encryptManifest(m, key)
  const sha = bytesToHex(sha256(bytes))
  const file = new File([bytes as BlobPart], 'drive-manifest', { type: MANIFEST_TYPE })
  await uploadBlobBlossom(file, driveServer(), loginMethod)
  await publishDrivePointer(publicKey, { sha256: sha, server: driveServer() }, loginMethod)
  return sha
}

// --- file (chunked) ---------------------------------------------------------

export interface UploadedFile { size: number; key: string; mime: string; name: string; chunks: DriveChunk[] }

/**
 * Cifra (chiave per-file) e carica un file spezzandolo in chunk. Legge un pezzo
 * alla volta via File.slice() → memoria limitata a ~un chunk anche per file da GB.
 * onProgress riporta (chunk fatti, totale). In caso di errore ripulisce i chunk
 * già caricati (li allega all'errore come `uploadedChunks` per il GC dello store).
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
  const chunks: DriveChunk[] = []
  onProgress?.(0, total)
  try {
    for (let i = 0; i < total; i++) {
      const slice = file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
      const ct = await encryptBytes(new Uint8Array(await slice.arrayBuffer()), fileKey)
      const sha = bytesToHex(sha256(ct))
      await uploadBlobBlossom(new File([ct as BlobPart], 'blob', { type: 'application/octet-stream' }), server, loginMethod)
      chunks.push({ sha256: sha, size: ct.length })
      onProgress?.(i + 1, total)
    }
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    ;(err as { uploadedChunks?: string[] }).uploadedChunks = chunks.map((c) => c.sha256)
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

async function fetchDecryptChunk(sha: string, key: CryptoKey): Promise<Uint8Array> {
  const res = await fetch(`${driveServer().replace(/\/+$/, '')}/${sha}`)
  if (!res.ok) throw new Error('download fallito')
  return decryptBytes(new Uint8Array(await res.arrayBuffer()), key)
}

/**
 * Scarica e decifra un file ricomponendo i chunk. Ogni chunk decifrato viene
 * copiato in un Blob (browser storage) e rilasciato dall'heap JS → memoria
 * limitata. Per file enormi preferire streamFileToWritable (streaming su disco).
 */
export async function downloadFileBlob(entry: DriveEntry): Promise<Blob> {
  const key = await importKeyB64(entry.key)
  const parts: BlobPart[] = []
  for (const c of entry.chunks) {
    parts.push(new Blob([(await fetchDecryptChunk(c.sha256, key)) as BlobPart]))
  }
  return new Blob(parts, { type: entry.mime || 'application/octet-stream' })
}

// Sink minimale: compatibile sia con WritableStream<Uint8Array> sia con il
// FileSystemWritableFileStream della File System Access API.
type ChunkSink = { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } }

/**
 * Streaming su disco: decifra chunk-per-chunk e scrive sul writable (File System
 * Access API). Nessun buffer dell'intero file → adatto a decine di GB.
 */
export async function streamFileToWritable(entry: DriveEntry, writable: ChunkSink): Promise<void> {
  const key = await importKeyB64(entry.key)
  const writer = writable.getWriter()
  try {
    for (const c of entry.chunks) await writer.write(await fetchDecryptChunk(c.sha256, key))
  } finally {
    await writer.close()
  }
}

/** Elimina un blob dal server (best-effort). Usato per chunk e manifest. */
export async function deleteFileBlob(sha256Hex: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha256Hex, driveServer(), loginMethod).catch(() => {})
}
