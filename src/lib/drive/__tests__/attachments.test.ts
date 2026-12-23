// Allegati chat nel manifest: dedup/seen, scadenza (pura, dipende da createdAt +
// limite globale) e "conserva" (spostare fuori da /allegati toglie origin → niente
// scadenza). Vedi Sito web/spec-allegati-drive. Tutto puro.
import { describe, it, expect } from 'vitest'
import {
  emptyManifest, addAttachmentEntries, isAttachmentExpired, expiredAttachments, moveEntry,
  validateManifest, ATTACHMENTS_FOLDER, type DriveEntry,
} from '../manifest'

const DAY = 86400

function chatEntry(over: Partial<DriveEntry> = {}): DriveEntry {
  return {
    id: over.id ?? 'e1', name: 'Immagine 2026-01-01.jpg', folder: ATTACHMENTS_FOLDER,
    size: 0, mime: 'image/jpeg', createdAt: 1000, key: '', chunks: [],
    origin: 'chat', msgId: over.msgId ?? 'm1',
    chat: { server: 'https://b.example', sha256: 'a'.repeat(64), key: 'k', nonce: 'n', size: 10 },
    ...over,
  }
}

describe('addAttachmentEntries', () => {
  it('aggiunge e registra i msgId in attachmentSeen', () => {
    const m = addAttachmentEntries(emptyManifest(), [chatEntry()])
    expect(m.files).toHaveLength(1)
    expect(m.attachmentSeen).toContain('m1')
  })
  it('salta i msgId già visti (dedup / no resurrezione)', () => {
    let m = addAttachmentEntries(emptyManifest(), [chatEntry()])
    // stesso msgId, id diverso: non deve rientrare
    m = addAttachmentEntries(m, [chatEntry({ id: 'e2', msgId: 'm1' })])
    expect(m.files).toHaveLength(1)
  })
  it('ritorna lo stesso manifest se non c\'è nulla di nuovo', () => {
    const m1 = addAttachmentEntries(emptyManifest(), [chatEntry()])
    const m2 = addAttachmentEntries(m1, [chatEntry({ id: 'e9', msgId: 'm1' })])
    expect(m2).toBe(m1)
  })
})

describe('isAttachmentExpired', () => {
  const now = 1000 + 400 * DAY
  it('scaduto oltre il limite (dalla data del messaggio)', () => {
    expect(isAttachmentExpired(chatEntry(), 360, now)).toBe(true)
  })
  it('non scaduto sotto il limite', () => {
    expect(isAttachmentExpired(chatEntry(), 500, now)).toBe(false)
  })
  it('retention 0 = mai', () => {
    expect(isAttachmentExpired(chatEntry(), 0, now)).toBe(false)
  })
  it('fuori da /allegati = mai (permanente)', () => {
    expect(isAttachmentExpired(chatEntry({ folder: '/' }), 360, now)).toBe(false)
  })
  it('entry non-chat = mai', () => {
    expect(isAttachmentExpired(chatEntry({ origin: undefined }), 360, now)).toBe(false)
  })
})

describe('moveEntry: conserva', () => {
  it('spostare un allegato fuori da /allegati toglie origin (permanente)', () => {
    const m = addAttachmentEntries(emptyManifest(), [chatEntry()])
    const moved = moveEntry(m, 'e1', '/')
    const f = moved.files.find((x) => x.id === 'e1')!
    expect(f.folder).toBe('/')
    expect(f.origin).toBeUndefined()
    expect(isAttachmentExpired(f, 360, 1000 + 999 * DAY)).toBe(false)
  })
  it('spostare dentro un\'altra sottocartella di /allegati resta a tempo', () => {
    const m = addAttachmentEntries(emptyManifest(), [chatEntry()])
    const moved = moveEntry(m, 'e1', '/altro')
    expect(moved.files[0].origin).toBeUndefined() // /altro != /allegati → permanente
  })
})

describe('expiredAttachments', () => {
  it('elenca solo gli allegati chat scaduti in /allegati', () => {
    let m = addAttachmentEntries(emptyManifest(), [
      chatEntry({ id: 'e1', msgId: 'm1', createdAt: 1000 }),
      chatEntry({ id: 'e2', msgId: 'm2', createdAt: 1000 + 500 * DAY }),
    ])
    const exp = expiredAttachments(m, 360, 1000 + 400 * DAY)
    expect(exp.map((e) => e.id)).toEqual(['e1'])
    m = m // no-op per chiarezza
  })
})

describe('validateManifest: retrocompat + chat', () => {
  it('accetta entry chat (chunks vuoti, chat ref) e preserva attachmentSeen', () => {
    const raw = {
      v: 2, updatedAt: 5, shares: [], attachmentSeen: ['m1'],
      files: [{ id: 'e1', name: 'x.jpg', folder: ATTACHMENTS_FOLDER, size: 0, mime: 'image/jpeg', createdAt: 1, key: '', chunks: [], origin: 'chat', msgId: 'm1', chat: { server: 'https://b', sha256: 'a'.repeat(64), key: 'k', nonce: 'n', size: 3 } }],
    }
    const m = validateManifest(raw)!
    expect(m).not.toBeNull()
    expect(m.files[0].chat?.sha256).toBe('a'.repeat(64))
    expect(m.files[0].origin).toBe('chat')
    expect(m.attachmentSeen).toEqual(['m1'])
  })
  it('manifest legacy senza attachmentSeen → array vuoto', () => {
    const raw = { v: 2, updatedAt: 0, shares: [], files: [] }
    expect(validateManifest(raw)!.attachmentSeen).toEqual([])
  })
})
