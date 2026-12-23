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
import { randomUUID } from '../uuid'
import { getMediaMessages } from '../db/database'
import { deleteBlobBlossom } from '../nostr/blossom'
import { sanitizeAttachmentName } from '../media/mediaCrypto'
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

// MIME di ripiego quando il messaggio non lo trasmette (allegati di gruppo in chiaro).
const MIME_BY_TYPE: Record<NonNullable<DecryptedMessage['mediaType']>, string> = {
  image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', file: 'application/octet-stream',
}

/** MIME del messaggio, con ripiego sul tipo media. */
function mimeOf(msg: DecryptedMessage): string {
  return msg.mediaMime || MIME_BY_TYPE[msg.mediaType ?? 'file'] || 'application/octet-stream'
}

/** Nome sintetico per l'entry: "Immagine 2026-06-12.jpg". */
function attachmentName(msg: DecryptedMessage): string {
  const date = new Date(msg.createdAt * 1000).toISOString().slice(0, 10)
  const label = LABEL[msg.mediaType ?? 'file'] ?? 'File'
  return `${label} ${date}.${extFor(mimeOf(msg))}`
}

/** Host Blossom da un URL di blob content-addressed (<server>/<sha>). */
function serverFromUrl(url: string): string {
  const i = url.lastIndexOf('/')
  return i > 0 ? url.slice(0, i) : url
}

/**
 * Entry Drive per un messaggio con allegato, o null se non ha nemmeno l'URL.
 * Due casi:
 *  - E2EE (DM e gruppi attuali): chiave+nonce+hash presenti → blob su Blossom,
 *    download via mediaCrypto con verifica integrità, delete Blossom possibile.
 *  - In chiaro (gruppi legacy): solo l'URL → download diretto, nessuna chiave,
 *    badge "non cifrato"; alla scadenza si toglie dal Drive (blob pubblico non
 *    cancellabile in modo affidabile).
 */
export function entryFromMessage(msg: DecryptedMessage): DriveEntry | null {
  if (!msg.mediaUrl) return null
  const mime = mimeOf(msg)
  const encrypted = !!(msg.mediaHash && msg.mediaKey && msg.mediaNonce)
  const size = msg.mediaSize ?? 0
  const chat = encrypted
    ? { server: serverFromUrl(msg.mediaUrl), sha256: msg.mediaHash!, key: msg.mediaKey!, nonce: msg.mediaNonce!, size, url: msg.mediaUrl }
    : { server: serverFromUrl(msg.mediaUrl), sha256: '', size, url: msg.mediaUrl }
  const name = msg.mediaName?.trim()
    ? sanitizeAttachmentName(msg.mediaName, mime)
    : attachmentName(msg)
  return {
    id: randomUUID(),
    name,
    folder: ATTACHMENTS_FOLDER,
    size,
    mime,
    createdAt: msg.createdAt, // decorrenza scadenza = data del messaggio
    key: '', // le entry chat non usano la chiave per-file del Drive: la chiave è in `chat`
    chunks: [],
    origin: 'chat',
    msgId: msg.id,
    chat,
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
 * a vuoto sui ricevuti, non sono nostri). Il msgId resta in attachmentSeen, così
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
