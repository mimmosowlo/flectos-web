// Il "filesystem" cifrato del Drive (Fase Drive): un indice dei file, cifrato con
// la DB-key e salvato come blob su Blossom (un puntatore NIP-78 dice qual è il
// manifest corrente). Le operazioni sono PURE (ritornano un nuovo manifest) →
// testabili senza rete. Spec: design interno Fase Drive §2.

import { encryptJson, decryptJson } from '../crypto/blobCrypto'

export const DRIVE_MANIFEST_VERSION = 1

export interface DriveEntry {
  id: string // uuid stabile (rename/move non lo cambiano)
  name: string
  folder: string // path cartella, es. "/" o "/foto"
  sha256: string // hash del blob CIFRATO su Blossom
  size: number // byte del ciphertext
  mime: string
  createdAt: number
  key: string // chiave AES-GCM per-file (base64), per la condivisione del singolo file
}

export interface DriveManifest {
  v: number
  updatedAt: number
  files: DriveEntry[]
}

export function emptyManifest(): DriveManifest {
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: Math.floor(Date.now() / 1000), files: [] }
}

// Normalizza un path cartella: "/", niente slash finale, con slash iniziale.
export function normFolder(folder: string): string {
  const f = ('/' + folder).replace(/\/+/g, '/').replace(/\/$/, '')
  return f === '' ? '/' : f
}

function touch(files: DriveEntry[]): DriveManifest {
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: Math.floor(Date.now() / 1000), files }
}

/** Aggiunge (o sostituisce per id) una entry. PURA. */
export function addEntry(m: DriveManifest, entry: DriveEntry): DriveManifest {
  const e = { ...entry, folder: normFolder(entry.folder) }
  return touch([...m.files.filter((f) => f.id !== e.id), e])
}

/** Rimuove una entry per id. PURA. */
export function removeEntry(m: DriveManifest, id: string): DriveManifest {
  return touch(m.files.filter((f) => f.id !== id))
}

/** Rinomina una entry. PURA. */
export function renameEntry(m: DriveManifest, id: string, name: string): DriveManifest {
  return touch(m.files.map((f) => (f.id === id ? { ...f, name } : f)))
}

/** Sposta una entry in un'altra cartella. PURA. */
export function moveEntry(m: DriveManifest, id: string, folder: string): DriveManifest {
  const nf = normFolder(folder)
  return touch(m.files.map((f) => (f.id === id ? { ...f, folder: nf } : f)))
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

/** Ricerca client-side sul nome (il server non vede nulla: E2EE). PURA. */
export function searchFiles(m: DriveManifest, query: string): DriveEntry[] {
  const q = query.toLowerCase().trim()
  if (!q) return []
  return m.files.filter((f) => f.name.toLowerCase().includes(q))
}

/** Byte totali occupati dai file del drive (ciphertext). PURA. */
export function totalBytes(m: DriveManifest): number {
  return m.files.reduce((s, f) => s + (f.size || 0), 0)
}

// --- cifratura del manifest (con la DB-key) ----------------------------------

export async function encryptManifest(m: DriveManifest, key: CryptoKey): Promise<Uint8Array> {
  return encryptJson(m, key)
}

export async function decryptManifest(bytes: Uint8Array, key: CryptoKey): Promise<DriveManifest> {
  return decryptJson<DriveManifest>(bytes, key)
}

/** Valida un manifest decifrato (formato + forma delle entry). PURA. */
export function validateManifest(x: unknown): DriveManifest | null {
  if (!x || typeof x !== 'object') return null
  const m = x as Partial<DriveManifest>
  if (m.v !== DRIVE_MANIFEST_VERSION || !Array.isArray(m.files)) return null
  for (const f of m.files) {
    if (!f || typeof f !== 'object') return null
    const e = f as Partial<DriveEntry>
    if (typeof e.id !== 'string' || typeof e.name !== 'string' || typeof e.sha256 !== 'string' || typeof e.key !== 'string') return null
  }
  return { v: DRIVE_MANIFEST_VERSION, updatedAt: m.updatedAt ?? 0, files: m.files as DriveEntry[] }
}
