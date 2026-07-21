// Condivisione di un SINGOLO file del Drive tramite link pubblico. Il file resta
// cifrato con la sua chiave per-file; il link porta la chiave nel FRAGMENT
// dell'URL (dopo #), che il browser NON invia mai al server. Un "descriptor"
// cifrato (nome/mime/size/chunks) è caricato su Blossom così il link resta corto
// anche per file multi-chunk. Revoca = eliminare il descriptor. Spec: Fase Drive §sharing.

import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { encryptJson, decryptJson, importKeyB64 } from '../crypto/blobCrypto'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { useAuthStore } from '../../store/authStore'
import type { DriveEntry, DriveChunk } from './manifest'

const SHARE_TYPE = 'application/vnd.flectos.drive-share'
export const SHARE_VERSION = 1

export interface ShareDescriptor {
  v: number
  name: string
  mime: string
  size: number
  chunks: DriveChunk[]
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
  const key = await importKeyB64(entry.key)
  const desc: ShareDescriptor = { v: SHARE_VERSION, name: entry.name, mime: entry.mime, size: entry.size, chunks: entry.chunks }
  const bytes = await encryptJson(desc, key)
  const sha = bytesToHex(sha256(bytes))
  await uploadBlobBlossom(new File([bytes as BlobPart], 'drive-share', { type: SHARE_TYPE }), server, loginMethod)
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const url = `${origin}/#/s/${sha}?k=${b64ToUrl(entry.key)}&srv=${encodeURIComponent(server)}`
  return { url, sha }
}

/** Revoca una condivisione: elimina il blob descriptor (i chunk del file restano). */
export async function revokeShare(sha: string, server: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha, server, loginMethod).catch(() => {})
}

/** Risolve un link di condivisione: scarica e decifra il descriptor. */
export async function resolveShare(sha: string, keyUrl: string, server: string): Promise<{ desc: ShareDescriptor; keyB64: string }> {
  // Parametri dal link non fidati: valida forma dell'hash e scheme del server.
  if (!/^[0-9a-f]{64}$/i.test(sha) || !/^https?:\/\//i.test(server)) throw new Error('Link di condivisione non valido.')
  const keyB64 = urlToB64(keyUrl)
  const key = await importKeyB64(keyB64)
  const res = await fetch(`${server.replace(/\/+$/, '')}/${sha}`)
  if (!res.ok) throw new Error('Condivisione non trovata o scaduta.')
  const desc = await decryptJson<ShareDescriptor>(new Uint8Array(await res.arrayBuffer()), key)
  if (!desc || desc.v !== SHARE_VERSION || !Array.isArray(desc.chunks) || typeof desc.name !== 'string') {
    throw new Error('Condivisione non valida.')
  }
  return { desc, keyB64 }
}
