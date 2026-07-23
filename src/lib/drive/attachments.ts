// Allegati chat → Drive. Indicizza i media dei DM (kind:15 E2EE) come entry nella
// cartella /allegati e ne applica la retention (scadenza globale, default 360gg).
// Tutto client-side, invocato al load del Drive. Spec: Sito web/spec-allegati-drive.
//
// Modello: ogni allegato è un SINGOLO blob su Blossom cifrato con mediaCrypto
// (chiave+nonce dal rumor), non un file chunked del Drive → l'entry porta un
// ChatBlobRef e il download usa il path mediaCrypto. La scadenza NON è persistita:
// è funzione pura di createdAt (data messaggio) + il limite globale (vedi
// isAttachmentExpired). Spostare fuori da /allegati = permanente.

import type { DecryptedMessage } from '../../types/nostr'
import { getMediaMessages } from '../db/database'
import { deleteBlobBlossom } from '../nostr/blossom'
import { useAuthStore } from '../../store/authStore'
import {
  addAttachmentEntries, expiredAttachments, removeEntry, ATTACHMENTS_FOLDER,
  type DriveManifest, type DriveEntry,
} from './manifest'

// Estensione dedotta dal MIME per dare un nome sensato (i DM non trasmettono il
// nome file originale: encryptFileForUpload lo azzera per privacy).
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/svg+xml': 'svg',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
  'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip',
}

function extFor(mime: string): string {
  if (EXT_BY_MIME[mime]) return EXT_BY_MIME[mime]
  const sub = mime.split('/')[1]?.split(';')[0]?.split('+')[0]
  return sub && /^[a-z0-9]{1,6}$/i.test(sub) ? sub.toLowerCase() : 'bin'
}

const LABEL: Record<NonNullable<DecryptedMessage['mediaType']>, string> = {
  image: 'Immagine', video: 'Video', audio: 'Audio', file: 'File',
}

/** Nome sintetico per l'entry: "Immagine 2026-06-12.jpg". */
function attachmentName(msg: DecryptedMessage): string {
  const mime = msg.mediaMime || msg.mediaType || 'application/octet-stream'
  const date = new Date(msg.createdAt * 1000).toISOString().slice(0, 10)
  const label = LABEL[msg.mediaType ?? 'file'] ?? 'File'
  return `${label} ${date}.${extFor(mime)}`
}

/** Host Blossom da un URL di blob content-addressed (<server>/<sha>). */
function serverFromUrl(url: string): string {
  const i = url.lastIndexOf('/')
  return i > 0 ? url.slice(0, i) : url
}

/**
 * Entry Drive per un messaggio con allegato E2EE, o null se non ha i dati per
 * essere ricostruito (manca chiave/nonce/hash/url → non è un media E2EE indicizzabile).
 */
export function entryFromMessage(msg: DecryptedMessage): DriveEntry | null {
  if (!msg.mediaUrl || !msg.mediaHash || !msg.mediaKey || !msg.mediaNonce) return null
  const mime = msg.mediaMime || 'application/octet-stream'
  return {
    id: crypto.randomUUID(),
    name: attachmentName(msg),
    folder: ATTACHMENTS_FOLDER,
    size: 0, // dimensione originale non trasmessa nei DM; ignota
    mime,
    createdAt: msg.createdAt, // decorrenza scadenza = data del messaggio
    key: '', // le entry chat non usano la chiave per-file del Drive: la chiave è in `chat`
    chunks: [],
    origin: 'chat',
    msgId: msg.id,
    chat: {
      server: serverFromUrl(msg.mediaUrl),
      sha256: msg.mediaHash,
      key: msg.mediaKey,
      nonce: msg.mediaNonce,
      size: 0,
    },
  }
}

/**
 * Indicizza gli allegati chat non ancora visti nel manifest. Ritorna il nuovo
 * manifest (identico se non c'è nulla di nuovo, così il chiamante evita il salvataggio).
 */
export async function indexChatAttachments(m: DriveManifest): Promise<DriveManifest> {
  const seen = new Set(m.attachmentSeen ?? [])
  const msgs = await getMediaMessages()
  const entries: DriveEntry[] = []
  for (const msg of msgs) {
    if (seen.has(msg.id)) continue
    const e = entryFromMessage(msg)
    if (e) entries.push(e)
  }
  if (entries.length === 0) return m
  return addAttachmentEntries(m, entries)
}

/**
 * Applica la retention: rimuove dal manifest gli allegati scaduti e prova a
 * cancellare i blob su Blossom (best-effort: pieno sugli inviati, silenziosamente
 * a vuoto sui ricevuti — non sono nostri). Il msgId resta in attachmentSeen, così
 * l'allegato non "resuscita" se il messaggio ri-sincronizza. Ritorna il nuovo
 * manifest (identico se non c'era nulla da purgare).
 */
export async function purgeExpiredAttachments(m: DriveManifest, retentionDays: number): Promise<DriveManifest> {
  const now = Math.floor(Date.now() / 1000)
  const expired = expiredAttachments(m, retentionDays, now)
  if (expired.length === 0) return m
  const { loginMethod } = useAuthStore.getState()
  let next = m
  for (const e of expired) {
    if (e.chat?.sha256) {
      await deleteBlobBlossom(e.chat.sha256, e.chat.server, loginMethod).catch(() => {})
    }
    next = removeEntry(next, e.id) // msgId resta in attachmentSeen (removeEntry lo preserva)
  }
  return next
}
