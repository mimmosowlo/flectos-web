// Il "filesystem" cifrato del Drive (Fase Drive): un indice dei file, cifrato con
// la DB-key e salvato come blob su Blossom (un puntatore NIP-78 dice qual è il
// manifest corrente). Le operazioni sono PURE (ritornano un nuovo manifest) →
// testabili senza rete. Spec: design interno Fase Drive §2.

import { encryptJson, decryptJson } from '../crypto/blobCrypto'

export const DRIVE_MANIFEST_VERSION = 2 // v2: file spezzato in chunk (v1 = singolo blob)

/** Un pezzo del file: blob CIFRATO su Blossom, < cap per-blob del server (chunking). */
export interface DriveChunk {
  sha256: string // hash del blob cifrato
  size: number // byte del ciphertext (per quota/GC)
}

/** Cartella speciale dove atterrano gli allegati delle chat. */
export const ATTACHMENTS_FOLDER = '/allegati'

/**
 * Descrittore di un allegato chat = SINGOLO blob su Blossom (non chunked). L'allegato
 * DM è cifrato con `mediaCrypto` (chiave+nonce, formato NIP-17 kind:15), diverso dal
 * formato a chunk del Drive: il download usa il path mediaCrypto (vedi driveService).
 * `key`/`nonce` assenti = blob in chiaro (allegati di gruppo legacy, Fase 2).
 */
export interface ChatBlobRef {
  server: string // host Blossom dove vive il blob (server di chi ha caricato)
  sha256: string // hash del ciphertext (== mediaHash, tag "x"). '' per il plaintext senza hash
  key?: string // AES-GCM key hex (mediaKey); assente = blob IN CHIARO (gruppi legacy)
  nonce?: string // AES-GCM nonce hex (mediaNonce)
  size: number // byte del ciphertext, per quota/UI
  url?: string // URL completo del blob (autoritativo per il download; usato per il plaintext NIP-96)
}

export interface DriveEntry {
  id: string // uuid stabile (rename/move non lo cambiano)
  name: string
  folder: string // path cartella, es. "/" o "/foto"
  size: number // byte del file ORIGINALE (plaintext), per la visualizzazione
  mime: string
  createdAt: number
  key: string // chiave AES-GCM per-file (base64), per la condivisione del singolo file
  chunks: DriveChunk[] // pezzi cifrati in ordine; ricomposti al download
  // --- allegati chat (presenti solo per le entry provenienti dalle chat) ---
  origin?: 'chat' // provenienza. Assente = file caricato nel Drive (permanente)
  chat?: ChatBlobRef // presente ⟺ entry a blob singolo (download via mediaCrypto)
  msgId?: string // id del messaggio sorgente (dedup + tombstone anti-resurrezione)
}

/** Riferimento a una condivisione pubblica attiva (per gestirla/revocarla). */
export interface ShareRef {
  sha: string // hash del blob descriptor
  entryId: string // file condiviso
  name: string
  server: string // dove vive il descriptor (per la revoca)
  createdAt: number
}

export interface DriveManifest {
  v: number
  updatedAt: number
  files: DriveEntry[]
  shares: ShareRef[]
  // msgId degli allegati chat già indicizzati: evita duplicati e "resurrezioni"
  // (un allegato eliminato/scaduto non torna se il messaggio ri-sincronizza).
  attachmentSeen?: string[]
}

export function emptyManifest(): DriveManifest {
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: Math.floor(Date.now() / 1000), files: [], shares: [], attachmentSeen: [] }
}

// Normalizza un path cartella: "/", niente slash finale, con slash iniziale.
export function normFolder(folder: string): string {
  const f = ('/' + folder).replace(/\/+/g, '/').replace(/\/$/, '')
  return f === '' ? '/' : f
}

function touch(files: DriveEntry[], shares: ShareRef[], seen: string[] = []): DriveManifest {
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: Math.floor(Date.now() / 1000), files, shares, attachmentSeen: seen }
}

/** Aggiunge (o sostituisce per id) una entry. PURA. */
export function addEntry(m: DriveManifest, entry: DriveEntry): DriveManifest {
  const e = { ...entry, folder: normFolder(entry.folder) }
  return touch([...m.files.filter((f) => f.id !== e.id), e], m.shares, m.attachmentSeen)
}

/** Rimuove una entry per id. PURA. */
export function removeEntry(m: DriveManifest, id: string): DriveManifest {
  return touch(m.files.filter((f) => f.id !== id), m.shares, m.attachmentSeen)
}

/** Rinomina una entry. PURA. */
export function renameEntry(m: DriveManifest, id: string, name: string): DriveManifest {
  return touch(m.files.map((f) => (f.id === id ? { ...f, name } : f)), m.shares, m.attachmentSeen)
}

/**
 * Sposta una entry in un'altra cartella. PURA. Spostare un allegato chat FUORI da
 * /allegati lo rende permanente (la scadenza dipende dal folder, vedi
 * isAttachmentExpired): la conserviamo come file normale togliendo `origin`.
 */
export function moveEntry(m: DriveManifest, id: string, folder: string): DriveManifest {
  const nf = normFolder(folder)
  return touch(
    m.files.map((f) => {
      if (f.id !== id) return f
      const moved = { ...f, folder: nf }
      if (f.origin === 'chat' && nf !== ATTACHMENTS_FOLDER) delete moved.origin
      return moved
    }),
    m.shares,
    m.attachmentSeen,
  )
}

/** Registra una condivisione. PURA. */
export function addShare(m: DriveManifest, ref: ShareRef): DriveManifest {
  return touch(m.files, [...m.shares.filter((s) => s.sha !== ref.sha), ref], m.attachmentSeen)
}

/** Rimuove una condivisione per sha del descriptor. PURA. */
export function removeShare(m: DriveManifest, sha: string): DriveManifest {
  return touch(m.files, m.shares.filter((s) => s.sha !== sha), m.attachmentSeen)
}

/**
 * Contenuto di una cartella: i file diretti + i nomi delle sottocartelle immediate.
 * PURA. `folder` è normalizzato.
 */
export function listFolder(m: DriveManifest, folder: string): { files: DriveEntry[]; subfolders: string[] } {
  const dir = normFolder(folder)
  const prefix = dir === '/' ? '/' : dir + '/'
  const files: DriveEntry[] = []
  const subs = new Set<string>()
  for (const f of m.files) {
    if (f.folder === dir) {
      files.push(f)
    } else if (f.folder.startsWith(prefix)) {
      const rest = f.folder.slice(prefix.length)
      subs.add(rest.split('/')[0]) // nome della sottocartella immediata
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name))
  return { files, subfolders: [...subs].sort() }
}

/** Entry contenute in una cartella (inclusi i suoi discendenti). PURA. */
export function folderEntries(m: DriveManifest, path: string): DriveEntry[] {
  const p = normFolder(path)
  return m.files.filter((f) => f.folder === p || f.folder.startsWith(p + '/'))
}

/**
 * Rinomina una cartella riscrivendo il prefisso su tutte le entry sotto di essa
 * (la cartella e i suoi discendenti). La root "/" non si rinomina. PURA.
 */
export function renameFolder(m: DriveManifest, path: string, newName: string): DriveManifest {
  const from = normFolder(path)
  if (from === '/') return m
  const parent = from.slice(0, from.lastIndexOf('/')) || '/'
  const to = normFolder(`${parent === '/' ? '' : parent}/${newName}`)
  if (to === from) return m
  const files = m.files.map((f) => {
    if (f.folder === from) return { ...f, folder: to }
    if (f.folder.startsWith(from + '/')) return { ...f, folder: to + f.folder.slice(from.length) }
    return f
  })
  return touch(files, m.shares, m.attachmentSeen)
}

/** Tutte le cartelle esistenti (con gli antenati intermedi), incluso "/". PURA. */
export function allFolders(m: DriveManifest): string[] {
  const set = new Set<string>(['/'])
  for (const f of m.files) {
    let cur = ''
    for (const p of f.folder.split('/').filter(Boolean)) {
      cur += '/' + p
      set.add(cur)
    }
  }
  return [...set].sort()
}

/** Ricerca client-side sul nome (il server non vede nulla: E2EE). PURA. */
export function searchFiles(m: DriveManifest, query: string): DriveEntry[] {
  const q = query.toLowerCase().trim()
  if (!q) return []
  return m.files.filter((f) => f.name.toLowerCase().includes(q))
}

/** Byte cifrati effettivamente stoccati per una entry (chunk, o blob chat). PURA. */
export function entryStoredBytes(e: DriveEntry): number {
  if (e.chat) return e.chat.size || 0
  return e.chunks.reduce((s, c) => s + (c.size || 0), 0)
}

// --- allegati chat: indicizzazione e scadenza ---------------------------------

/**
 * Aggiunge in blocco le entry di allegati chat e ne registra i msgId in
 * `attachmentSeen` (dedup + tombstone). Salta i msgId già visti. PURA.
 */
export function addAttachmentEntries(m: DriveManifest, entries: DriveEntry[]): DriveManifest {
  const seen = new Set(m.attachmentSeen ?? [])
  const fresh = entries.filter((e) => !e.msgId || !seen.has(e.msgId))
  if (fresh.length === 0) return m
  for (const e of fresh) if (e.msgId) seen.add(e.msgId)
  const byId = new Set(fresh.map((e) => e.id))
  const files = [...m.files.filter((f) => !byId.has(f.id)), ...fresh.map((e) => ({ ...e, folder: normFolder(e.folder) }))]
  return touch(files, m.shares, [...seen])
}

/**
 * Scaduto? È una funzione PURA di createdAt (= data messaggio) + il limite globale.
 * Solo gli allegati chat ancora dentro /allegati scadono; spostarli fuori (folder
 * diverso) li rende permanenti. retentionDays <= 0 = "Mai" (nessuna scadenza).
 */
export function isAttachmentExpired(e: DriveEntry, retentionDays: number, nowSec: number): boolean {
  if (e.origin !== 'chat' || e.folder !== ATTACHMENTS_FOLDER) return false
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return false
  return e.createdAt + retentionDays * 86400 < nowSec
}

/** Allegati chat scaduti da purgare. PURA. */
export function expiredAttachments(m: DriveManifest, retentionDays: number, nowSec: number): DriveEntry[] {
  return m.files.filter((e) => isAttachmentExpired(e, retentionDays, nowSec))
}

/** Byte totali occupati dai file del drive (ciphertext stoccato). PURA. */
export function totalBytes(m: DriveManifest): number {
  return m.files.reduce((s, f) => s + entryStoredBytes(f), 0)
}

/** Tutti gli sha dei chunk referenziati dal manifest (per il GC). PURA. */
export function referencedChunkShas(m: DriveManifest): Set<string> {
  const set = new Set<string>()
  for (const f of m.files) for (const c of f.chunks) set.add(c.sha256)
  return set
}

// --- cifratura del manifest (con la DB-key) ----------------------------------

export async function encryptManifest(m: DriveManifest, key: CryptoKey): Promise<Uint8Array> {
  return encryptJson(m, key)
}

export async function decryptManifest(bytes: Uint8Array, key: CryptoKey): Promise<DriveManifest> {
  return decryptJson<DriveManifest>(bytes, key)
}

/**
 * Normalizza una entry grezza nella forma v2 (con chunks). Accetta anche la
 * forma v1 (singolo `sha256`) convertendola in un chunk. PURA. null se invalida.
 */
function normalizeEntry(raw: unknown): DriveEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Record<string, unknown>
  if (typeof e.id !== 'string' || typeof e.name !== 'string' || typeof e.key !== 'string') return null

  // Allegato chat: entry a blob singolo (nessun chunk). Riconosciuta da `chat`.
  const chat = normalizeChatRef(e.chat)

  let chunks: DriveChunk[]
  if (Array.isArray(e.chunks)) {
    chunks = []
    for (const c of e.chunks) {
      if (!c || typeof (c as DriveChunk).sha256 !== 'string' || typeof (c as DriveChunk).size !== 'number') return null
      chunks.push({ sha256: (c as DriveChunk).sha256, size: (c as DriveChunk).size })
    }
  } else if (typeof e.sha256 === 'string') {
    // legacy v1: il file era un singolo blob.
    chunks = [{ sha256: e.sha256, size: typeof e.size === 'number' ? e.size : 0 }]
  } else if (chat) {
    // entry allegato chat: nessun chunk, il blob è referenziato da `chat`.
    chunks = []
  } else {
    return null
  }

  const out: DriveEntry = {
    id: e.id,
    name: e.name,
    folder: typeof e.folder === 'string' ? e.folder : '/',
    size: typeof e.size === 'number' ? e.size : chunks.reduce((s, c) => s + c.size, 0),
    mime: typeof e.mime === 'string' ? e.mime : 'application/octet-stream',
    createdAt: typeof e.createdAt === 'number' ? e.createdAt : 0,
    key: e.key,
    chunks,
  }
  if (e.origin === 'chat') out.origin = 'chat'
  if (chat) out.chat = chat
  if (typeof e.msgId === 'string') out.msgId = e.msgId
  return out
}

/** Normalizza un ChatBlobRef grezzo. null se invalido/assente. PURA. */
function normalizeChatRef(raw: unknown): ChatBlobRef | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  if (typeof c.server !== 'string' || typeof c.sha256 !== 'string') return null
  const ref: ChatBlobRef = { server: c.server, sha256: c.sha256, size: typeof c.size === 'number' ? c.size : 0 }
  if (typeof c.key === 'string') ref.key = c.key
  if (typeof c.nonce === 'string') ref.nonce = c.nonce
  if (typeof c.url === 'string') ref.url = c.url
  return ref
}

/** Valida (e normalizza) un manifest decifrato. Accetta v1 e v2. PURA. */
export function validateManifest(x: unknown): DriveManifest | null {
  if (!x || typeof x !== 'object') return null
  const m = x as Partial<DriveManifest>
  if ((m.v !== 1 && m.v !== DRIVE_MANIFEST_VERSION) || !Array.isArray(m.files)) return null
  const files: DriveEntry[] = []
  for (const f of m.files) {
    const e = normalizeEntry(f)
    if (!e) return null
    files.push(e)
  }
  // shares è opzionale (manifest v1/v2 senza condivisioni): normalizza ciò che è valido.
  const shares: ShareRef[] = []
  if (Array.isArray(m.shares)) {
    for (const s of m.shares) {
      const r = s as Partial<ShareRef>
      if (typeof r.sha === 'string' && typeof r.entryId === 'string' && typeof r.name === 'string' && typeof r.server === 'string') {
        shares.push({ sha: r.sha, entryId: r.entryId, name: r.name, server: r.server, createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0 })
      }
    }
  }
  const attachmentSeen = Array.isArray(m.attachmentSeen) ? m.attachmentSeen.filter((x): x is string => typeof x === 'string') : []
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: m.updatedAt ?? 0, files, shares, attachmentSeen }
}
