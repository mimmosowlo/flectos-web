import { getDbKey } from '../crypto/keys'
import { deleteDraft, getAllDrafts, getDraft, saveDraft } from '../db/database'

const DRAFT_PREFIX = 'draft:'
const listeners = new Set<() => void>()

export function subscribeDrafts(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function notifyDraftsChanged(): void {
  for (const fn of listeners) {
    try { fn() } catch { /* noop */ }
  }
}

function getSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

function safeSessionGet(key: string): string {
  try {
    return getSessionStorage()?.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    getSessionStorage()?.setItem(key, value)
  } catch {
    /* sessionStorage non disponibile o pieno: la bozza resta comunque nello stato React */
  }
}

function safeSessionRemove(key: string): void {
  try {
    getSessionStorage()?.removeItem(key)
  } catch {
    /* noop */
  }
}

/** Lettura sincrona dalla memoria di sessione (utile al primo render senza sfarfallio). */
export function readSessionDraft(key: string): string {
  if (!key) return ''
  return safeSessionGet(DRAFT_PREFIX + key)
}

/** Rimuove la singola bozza temporanea in sessionStorage (es. blocco/eliminazione chat). */
export function removeSessionDraft(key: string): void {
  if (!key) return
  safeSessionRemove(DRAFT_PREFIX + key)
  notifyDraftsChanged()
}

/** Verifica che una bozza pendente appartenga ancora alla sessione e all'identità attive. */
export function shouldFlushDraft(params: {
  isAuthenticated: boolean
  currentPubkey: string
  draftOwner: string
}): boolean {
  return Boolean(
    params.isAuthenticated &&
    params.draftOwner &&
    params.currentPubkey === params.draftOwner,
  )
}

/** Svuota tutte le bozze temporanee salvate in sessionStorage. */
export function clearSessionDrafts(): void {
  const storage = getSessionStorage()
  if (!storage) return
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && k.startsWith(DRAFT_PREFIX)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
    if (keys.length > 0) notifyDraftsChanged()
  } catch {
    /* noop */
  }
}

/** Restituisce tutte le bozze non vuote (IndexedDB cifrato + overlay sessionStorage). */
export async function readAllDrafts(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (getDbKey()) {
    const persisted = await getAllDrafts().catch(() => ({}))
    for (const [k, v] of Object.entries(persisted)) {
      if (v.trim().length > 0) out[k] = v
    }
  }
  const storage = getSessionStorage()
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const rawKey = storage.key(i)
        if (!rawKey || !rawKey.startsWith(DRAFT_PREFIX)) continue
        const k = rawKey.slice(DRAFT_PREFIX.length)
        const v = storage.getItem(rawKey) ?? ''
        if (k && v.trim().length > 0) out[k] = v
      }
    } catch {
      /* noop */
    }
  }
  return out
}

/**
 * Legge la bozza di una conversazione:
 * - se la chiave at-rest è disponibile, promuove un'eventuale bozza scritta
 *   prima dello sblocco in sessionStorage dentro IndexedDB cifrato (e ripulisce
 *   la copia in chiaro in sessionStorage), altrimenti decifra da IndexedDB;
 * - senza chiave at-rest, legge soltanto sessionStorage (mai chiaro su disco).
 */
export async function readDraft(key: string): Promise<string> {
  if (!key) return ''
  const sessionText = safeSessionGet(DRAFT_PREFIX + key)
  if (getDbKey()) {
    if (sessionText) {
      const saved = await saveDraft(key, sessionText).catch(() => false)
      if (saved) {
        safeSessionRemove(DRAFT_PREFIX + key)
        notifyDraftsChanged()
      }
      return sessionText
    }
    return getDraft(key).catch(() => '')
  }
  return sessionText
}

/**
 * Salva o rimuove la bozza di una conversazione:
 * - stringa vuota: cancella sia sessionStorage sia IndexedDB;
 * - con chiave at-rest: salva cifrata in IndexedDB ed elimina l'eventuale copia
 *   in sessionStorage (fallback a sessionStorage solo se il DB non è pronto/anonimo);
 * - senza chiave at-rest: solo sessionStorage (mai chiaro su IndexedDB).
 */
export async function writeDraft(key: string, text: string): Promise<void> {
  if (!key) return
  if (!text) {
    safeSessionRemove(DRAFT_PREFIX + key)
    await deleteDraft(key).catch(() => {})
    notifyDraftsChanged()
    return
  }
  if (getDbKey()) {
    const saved = await saveDraft(key, text).catch(() => false)
    if (saved) safeSessionRemove(DRAFT_PREFIX + key)
    else safeSessionSet(DRAFT_PREFIX + key, text)
    notifyDraftsChanged()
    return
  }
  safeSessionSet(DRAFT_PREFIX + key, text)
  notifyDraftsChanged()
}
