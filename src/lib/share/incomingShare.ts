import { normalizeAttachmentMime, sanitizeAttachmentName } from '../media/mediaCrypto'
import { parseContactInput } from '../nostr/contactInput'
import { composeSharedText, type StoredShareRecord } from './shareTargetPolicy'

export type IncomingSharePayload =
  | { kind: 'text'; text: string }
  | { kind: 'files'; files: File[]; caption: string; truncatedCount: number }

/**
 * Returns the trimmed contact string only for explicit Nostr pubkeys/links or
 * Flectos group invites. Plain email addresses and regular URLs stay normal text
 * shares so they are never hijacked into the New Chat modal.
 */
export function extractSharedContact(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const parsed = parseContactInput(trimmed)
  if (!parsed) return null
  if (parsed.kind === 'pubkey' || parsed.kind === 'groupInvite') {
    return trimmed
  }
  return null
}

/**
 * Wraps incoming OS/browser File objects with sanitized names and normalized
 * MIME types (falling back to `application/octet-stream`).
 */
export function normalizeSharedFiles(files: File[]): File[] {
  return files.map((file) => {
    const normMime = normalizeAttachmentMime(file.type)
    const safeName = sanitizeAttachmentName(file.name, normMime)
    if (safeName === file.name && normMime === file.type) return file
    return new File([file], safeName, {
      type: normMime,
      lastModified: file.lastModified || Date.now(),
    })
  })
}

export function recordToPayload(record: StoredShareRecord): IncomingSharePayload | null {
  const caption = composeSharedText({
    title: record.title,
    text: record.text,
    url: record.url,
  })
  if (record.files.length > 0) {
    return {
      kind: 'files',
      files: normalizeSharedFiles(record.files),
      caption,
      truncatedCount: Math.max(0, record.truncatedCount || 0),
    }
  }
  if (!caption) return null
  return { kind: 'text', text: caption }
}
