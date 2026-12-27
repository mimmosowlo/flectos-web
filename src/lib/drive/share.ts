// Condivisione di un SINGOLO file del Drive tramite link pubblico. Il file resta
// cifrato con la sua chiave per-file; il link porta la chiave nel FRAGMENT
// dell'URL (dopo #), che il browser NON invia mai al server. Un "descriptor"
// cifrato (nome/mime/size/chunks) è caricato su Blossom così il link resta corto
// anche per file multi-chunk. Revoca = eliminare il descriptor. Spec: Fase Drive §sharing.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { encryptJson, decryptJson, importKeyB64, generateFileKey, exportKeyB64 } from '../crypto/blobCrypto'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { useAuthStore } from '../../store/authStore'
import type { DriveEntry, DriveChunk } from './manifest'
import { readBytesBounded } from './manifestFetch'
import { sanitizeAttachmentName } from '../media/mediaCrypto'
import { t } from '../../i18n'
import { getBackendOrigin } from '../desktop/bridge'

const SHARE_TYPE = 'application/vnd.flectos.drive-share'
const HEX64 = /^[0-9a-f]{64}$/i
const MAX_SHARE_DESCRIPTOR_BYTES = 1024 * 1024 // 1 MiB
export const SHARE_VERSION = 2 // v2: chiave di share dedicata; il descriptor porta la chiave del file

export interface ShareDescriptor {
  v: number
  name: string
  mime: string
  size: number
  chunks: DriveChunk[]
  fileKey: string // chiave AES del file (base64) per decifrare i chunk
}

// base64 standard <-> base64url (per l'uso in URL, senza +/=).
function b64ToUrl(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function urlToB64(u: string): string {
  const s = u.replace(/-/g, '+').replace(/_/g, '/')
  return s + '='.repeat((4 - (s.length % 4)) % 4)
}

/**
 * Crea un link di condivisione per una entry: cifra un descriptor con la chiave
 * del file, lo carica su Blossom e ritorna URL + sha del descriptor (per la revoca).
 */
export async function createShareLink(entry: DriveEntry, server: string): Promise<{ url: string; sha: string }> {
  const { loginMethod } = useAuthStore.getState()
  // Chiave di share dedicata: cifra il descriptor (che contiene la chiave del
  // file). Nel link va SOLO la share-key → la chiave del file non sta nell'URL.
  const shareKey = await generateFileKey()
  const desc: ShareDescriptor = { v: SHARE_VERSION, name: entry.name, mime: entry.mime, size: entry.size, chunks: entry.chunks, fileKey: entry.key }
  const bytes = await encryptJson(desc, shareKey)
  const sha = bytesToHex(sha256(bytes))
  await uploadBlobBlossom(new File([bytes as BlobPart], 'drive-share', { type: SHARE_TYPE }), server, loginMethod)
  const origin = getBackendOrigin()
  const url = `${origin}/#/s/${sha}?k=${b64ToUrl(await exportKeyB64(shareKey))}&srv=${encodeURIComponent(server)}`
  return { url, sha }
}

/** Revoca una condivisione: elimina il blob descriptor (i chunk del file restano). */
export async function revokeShare(sha: string, server: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha, server, loginMethod).catch(() => {})
}

/**
 * Risolve un link di condivisione: decifra il descriptor con la share-key del
 * link e ne estrae la chiave del file (`keyB64`) per scaricare i chunk.
 */
export async function resolveShare(sha: string, keyUrl: string, server: string): Promise<{ desc: ShareDescriptor; keyB64: string }> {
  // Parametri dal link non fidati: valida forma dell'hash e scheme del server.
  if (!HEX64.test(sha) || !/^https:\/\//i.test(server)) throw new Error(t('drive.error.shareLinkInvalid'))
  const shareKey = await importKeyB64(urlToB64(keyUrl))
  // `no-referrer`: oltre a non dire DA DOVE arriva la richiesta, non manda il
  // percorso del link (che contiene la share-key nel FRAGMENT: i browser non lo
  // trasmettono, ma un `Referer` mal calcolato da un proxy non deve poterlo fare).
  const res = await fetch(`${server.replace(/\/+$/, '')}/${sha}`, { referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(t('drive.error.shareNotFound'))
  const raw = await readBytesBounded(res, MAX_SHARE_DESCRIPTOR_BYTES)
  if (!raw) throw new Error(t('drive.error.shareInvalid'))
  if (bytesToHex(sha256(raw)) !== sha.toLowerCase()) throw new Error(t('drive.error.shareInvalid'))
  const desc = await decryptJson<ShareDescriptor>(raw, shareKey)
  if (
    !desc ||
    desc.v !== SHARE_VERSION ||
    !Array.isArray(desc.chunks) ||
    typeof desc.name !== 'string' ||
    typeof desc.fileKey !== 'string' ||
    desc.chunks.some((c) => !c || typeof c.sha256 !== 'string' || !HEX64.test(c.sha256) || typeof c.size !== 'number' || !Number.isFinite(c.size) || c.size < 0)
  ) {
    throw new Error(t('drive.error.shareInvalid'))
  }
  const safeName = sanitizeAttachmentName(desc.name, desc.mime)
  return { desc: { ...desc, name: safeName }, keyB64: desc.fileKey } // keyB64 = chiave del file, per i chunk
}
