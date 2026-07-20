// Orchestrazione del Drive: cifra/carica/scarica/elimina file su Blossom e
// sincronizza il manifest (blob cifrato + puntatore NIP-78). Consumer di Blossom,
// zero server nuovo. Spec: design interno Fase Drive §3.
//
// LIMITE v1: file bufferizzato in memoria per cifrarlo (cap ~100MB, coerente col
// limite body Cloudflare). Cross-device richiede la stessa DB-key (login seed-derived),
// come il backup. Tutti i blob del manifest stanno sul server corrente.

import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { getDbKey } from '../crypto/keys'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { encryptBytes, decryptBytes, generateFileKey, exportKeyB64, importKeyB64 } from '../crypto/blobCrypto'
import {
  encryptManifest, decryptManifest, validateManifest, type DriveManifest, type DriveEntry,
} from './manifest'
import { publishDrivePointer, fetchDrivePointer } from './pointer'

// Stesso cap per-blob del server Blossom (functions/lib/blossom/http.ts
// MAX_BLOB_BYTES = 500 MiB). NOTA: il tetto EFFETTIVO è comunque il minore tra
// questo, il limite body di Cloudflare (~100MB non-Enterprise) e la memoria del
// browser (il file viene cifrato in memoria: file molto grandi possono fallire su mobile).
export const MAX_FILE_BYTES = 500 * 1024 * 1024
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

// --- file -------------------------------------------------------------------

/** Cifra (chiave per-file) e carica un file. Ritorna i dati per la DriveEntry. */
export async function uploadFileBlob(file: File): Promise<{ sha256: string; size: number; key: string; mime: string; name: string }> {
  if (file.size > MAX_FILE_BYTES) throw new Error('file_too_large')
  const { loginMethod } = useAuthStore.getState()
  const fileKey = await generateFileKey()
  const ct = await encryptBytes(new Uint8Array(await file.arrayBuffer()), fileKey)
  const sha = bytesToHex(sha256(ct))
  await uploadBlobBlossom(new File([ct as BlobPart], 'blob', { type: 'application/octet-stream' }), driveServer(), loginMethod)
  return {
    sha256: sha,
    size: ct.length,
    key: await exportKeyB64(fileKey),
    mime: file.type || 'application/octet-stream',
    name: file.name,
  }
}

/** Scarica e decifra un file. Ritorna un Blob pronto per il salvataggio. */
export async function downloadFileBlob(entry: DriveEntry): Promise<Blob> {
  const res = await fetch(`${driveServer().replace(/\/+$/, '')}/${entry.sha256}`)
  if (!res.ok) throw new Error('download fallito')
  const ct = new Uint8Array(await res.arrayBuffer())
  const plain = await decryptBytes(ct, await importKeyB64(entry.key))
  return new Blob([plain as BlobPart], { type: entry.mime || 'application/octet-stream' })
}

/** Elimina il blob di un file dal server (best-effort). */
export async function deleteFileBlob(sha256Hex: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha256Hex, driveServer(), loginMethod).catch(() => {})
}
