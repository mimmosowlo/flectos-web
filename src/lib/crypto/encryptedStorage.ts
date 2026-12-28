import { type StateStorage } from 'zustand/middleware'
import { getDbKey } from './keys'
import { useAuthStore } from '../../store/authStore'
import { atRestWriteMode, deferWrite, cancelDeferredWrites, atRestWritesPaused, trackAtRestWrite } from '../db/atRestPolicy'
import { useAtRestStore } from '../../store/atRestStore'

// StateStorage per zustand/persist che cifra i valori AES-GCM a riposo con la DB key
// (la stessa dei messaggi, derivata nel worker dalla privkey). Usata dagli store che
// contengono metadati sensibili (grafo sociale: blocchi, contatti, nickname, cache
// profili). Vedi audit privacy #11.
//
// Comportamento:
//  - login con chiave locale (nsec/generated/passkey) → DB key disponibile → cifrato;
//  - login NIP-07/NIP-46 → nessuna DB key locale → plaintext, come i messaggi (documentato);
//  - retrocompat: i dati già salvati in chiaro (senza prefisso "enc:") vengono letti
//    invariati e migrati a cifrato al primo write con la chiave disponibile.
//
// La DB key non è pronta all'import (arriva dopo il login): getItem su un blob cifrato
// senza chiave restituisce null (lo store resta vuoto) e viene ri-caricato via
// registerRehydrate/flushDbKeyReady quando la chiave arriva. setItem NON sovrascrive un
// blob cifrato quando la chiave non è pronta (anti-clobber: evita di perdere i dati
// scrivendo uno stato vuoto pre-rehydrate).

const ENC_PREFIX = 'enc:'
const revisions = new Map<string, number>()
function nextRevision(name: string): number { const version = (revisions.get(name) ?? 0) + 1; revisions.set(name, version); return version }

function u8ToB64(buf: Uint8Array): string {
  let s = ''
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i])
  return btoa(s)
}

function b64ToU8(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function encryptValue(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext))
  const packed = new Uint8Array(12 + ct.byteLength)
  packed.set(iv, 0)
  packed.set(new Uint8Array(ct), 12)
  return ENC_PREFIX + u8ToB64(packed)
}

async function decryptValue(stored: string, key: CryptoKey): Promise<string> {
  const packed = b64ToU8(stored.slice(ENC_PREFIX.length))
  const iv = packed.slice(0, 12)
  const ct = packed.slice(12)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return new TextDecoder().decode(pt)
}

// Namespace la chiave di storage per identità (#14). Senza, tutti gli account
// scrivono sullo stesso nome: il login di un secondo account (che decifra a vuoto
// i blob del primo → store vuoto → write) sovrascriverebbe i dati del primo.
// Pre-login (nessuna pubkey) resta il nome "legacy", migrato al primo accesso.
function scopedName(name: string): string {
  const pk = useAuthStore.getState().publicKey
  return pk ? `${name}::${pk}` : name
}

/**
 * C'è un blob CIFRATO che non siamo ancora in grado di leggere?
 *
 * `getItem` restituisce null in due casi che per zustand sono indistinguibili
 * (entrambi «reidratazione riuscita, nessun errore»): non c'è nulla da leggere,
 * oppure c'è un blob `enc:` e la DB key non è ancora arrivata. Gli store che
 * devono fallire CHIUSO finché non hanno letto davvero i propri dati (F-41)
 * devono distinguerli, e solo lo storage può farlo.
 *
 * Un blob cifrato con la chiave PRESENTE non conta come illeggibile: se il
 * decrypt fallisce è il record di un'altra identità, e lì la risposta giusta è
 * «store vuoto», non «fail-closed per sempre».
 */
export function hasUnreadableBlob(name: string): boolean {
  if (getDbKey()) return false
  const scoped = scopedName(name)
  // Stessa risoluzione di getItem, legacy incluso: altrimenti il blob si
  // "nasconde" dietro al nome sbagliato e il fail-closed non scatta.
  let raw = localStorage.getItem(scoped)
  if (raw == null && scoped !== name) raw = localStorage.getItem(name)
  return raw != null && raw.startsWith(ENC_PREFIX)
}

export function createEncryptedStorage(): StateStorage {
  return {
    getItem: async (name) => {
      const scoped = scopedName(name)
      // Preferisci la chiave namespacizzata; in mancanza migra dal blob legacy
      // (scritto prima del namespacing). Se il legacy è di un'altra identità il
      // decrypt fallirà comunque → null, nessuna migrazione errata.
      let raw = localStorage.getItem(scoped)
      if (raw == null && scoped !== name) raw = localStorage.getItem(name)
      if (raw == null) return null
      if (!raw.startsWith(ENC_PREFIX)) {
        // Only a namespaced blob has an unambiguous owner. Upgrade on hydration,
        // not merely on a later user edit; never assign a shared legacy blob.
        const owner = useAuthStore.getState().publicKey
        const key = getDbKey()
        const version = revisions.get(scoped) ?? 0
        if (owner && key && useAtRestStore.getState().richiesta && !atRestWritesPaused(owner) && localStorage.getItem(scoped) === raw) {
          await trackAtRestWrite(owner, async () => {
            const encrypted = await encryptValue(raw, key)
            if (useAuthStore.getState().publicKey !== owner || getDbKey() !== key ||
                !useAtRestStore.getState().richiesta || atRestWritesPaused(owner) ||
                (revisions.get(scoped) ?? 0) !== version || localStorage.getItem(scoped) !== raw) return
            localStorage.setItem(scoped, encrypted)
          })
        }
        return raw
      }
      const key = getDbKey()
      if (!key) return null // cifrato ma chiave non pronta → store vuoto finché rehydrate
      try {
        return await decryptValue(raw, key)
      } catch {
        return null // record di un'altra identità / chiave errata: non leggibile
      }
    },
    setItem: async (name, value) => {
      const scoped = scopedName(name)
      const owner = useAuthStore.getState().publicKey
      cancelDeferredWrites('storage:' + scoped, owner)
      const revision = nextRevision(scoped)
      const unchanged = () => revisions.get(scoped) === revision
      const key = getDbKey()
      if (key && !atRestWritesPaused(owner)) {
        await trackAtRestWrite(owner, async () => {
          const encrypted = await encryptValue(value, key)
          if (unchanged()) localStorage.setItem(scoped, encrypted)
        })
        return
      }
      // Nessuna chiave: NON sovrascrivere un blob cifrato esistente (anti-clobber),
      // altrimenti un write pre-rehydrate (stato vuoto) distruggerebbe i dati.
      const existing = localStorage.getItem(scoped)

      // FL-06 (audit 2026-09-21): senza chiave e senza consenso esplicito al chiaro
      // la scrittura si RINVIA. Prima finiva in chiaro in localStorage mentre
      // l'impostazione diceva "cifratura attiva": qui ci passano block list,
      // contatti, soprannomi, profilo, override TURN e lo stato anti-rollback.
      if (atRestWritesPaused(owner) || (!(existing && existing.startsWith(ENC_PREFIX)) &&
          atRestWriteMode({
            hasKey: false,
            atRestRequested: useAtRestStore.getState().richiesta,
            plaintextOptIn: useAtRestStore.getState().plaintextOptIn,
          }) === 'defer')) {
        deferWrite(async (isCurrent) => trackAtRestWrite(owner, async () => {
          if (!isCurrent() || !unchanged()) return
          if (atRestWritesPaused(owner)) throw new Error('AT_REST_TRANSITION_PENDING')
          const k = getDbKey()
          if (k) {
            const encrypted = await encryptValue(value, k)
            if (isCurrent() && unchanged()) localStorage.setItem(scoped, encrypted)
            return
          }
          if (atRestWriteMode({ hasKey: false, atRestRequested: useAtRestStore.getState().richiesta, plaintextOptIn: useAtRestStore.getState().plaintextOptIn }) === 'defer') {
            // No key/consent: keep the original operation suspended.
            throw new Error('AT_REST_KEY_PENDING')
          }
          // L'utente ha acconsentito al chiaro mentre eravamo in coda: la scrittura
          // si fa come prima del fix, con lo stesso anti-clobber.
          const now = localStorage.getItem(scoped)
          if (now && now.startsWith(ENC_PREFIX)) return
          if (isCurrent() && unchanged()) localStorage.setItem(scoped, value)
        }), { owner, tags: ['storage:' + scoped] })
        return
      }

      if (existing && existing.startsWith(ENC_PREFIX)) return
      localStorage.setItem(scoped, value) // NIP-07/46 o pre-login: plaintext, come i messaggi
    },
    removeItem: (name) => {
      nextRevision(scopedName(name))
      cancelDeferredWrites('storage:' + scopedName(name), useAuthStore.getState().publicKey)
      localStorage.removeItem(scopedName(name))
    },
  }
}

/** Explicit encryption opt-out must preserve persisted metadata as well as DB rows. */
export async function rewriteEncryptedStoragePlaintext(owner: string): Promise<void> {
  const key = getDbKey()
  if (!key) return
  if (useAuthStore.getState().publicKey !== owner) throw new Error('AT_REST_IDENTITY_CHANGED')
  for (const name of Object.keys(localStorage)) {
    if (name.includes('::') && !name.endsWith('::' + owner)) continue
    const raw = localStorage.getItem(name)
    if (!raw?.startsWith(ENC_PREFIX)) continue
    try {
      const plain = await decryptValue(raw, key)
      if (useAuthStore.getState().publicKey !== owner || getDbKey() !== key) throw new Error('AT_REST_IDENTITY_CHANGED')
      if (localStorage.getItem(name) === raw) {
        const target = name.includes('::') ? name : name + '::' + owner
        localStorage.setItem(target, plain)
      }
    } catch (error) {
      if (useAuthStore.getState().publicKey !== owner || getDbKey() !== key) throw error
      /* A legacy record belonging to another identity is untouched. */
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Rimuove dal record legacy unscoped (`name`) solo la slice dell'identità `owner`
 * per i campi mappa indicati. Se tutte le mappe restano vuote, elimina del tutto
 * la chiave legacy in chiaro; se restano altri account, li preserva intatti fino
 * al loro accesso (PRIV-11).
 */
export function pruneLegacyOwnerSlice(
  name: string,
  owner: string,
  mapFields: readonly string[],
  storage?: Storage,
): void {
  try {
    const store = storage ?? localStorage
    if (!owner) return
    const raw = store.getItem(name)
    if (!raw || raw.startsWith(ENC_PREFIX)) return
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.state)) return
    const state = parsed.state
    let changed = false
    for (const field of mapFields) {
      const map = state[field]
      if (isPlainRecord(map) && Object.prototype.hasOwnProperty.call(map, owner)) {
        delete map[owner]
        changed = true
      }
    }
    if (!changed) return
    const anyLeft = mapFields.some((field) => {
      const map = state[field]
      return isPlainRecord(map) && Object.keys(map).length > 0
    })
    if (!anyLeft) {
      store.removeItem(name)
    } else {
      store.setItem(name, JSON.stringify(parsed))
    }
  } catch {
    /* storage non disponibile o JSON legacy malformato */
  }
}

export function legacyHasOwnerSlice(name: string, owner: string, mapFields: readonly string[]): boolean {
  try {
    if (!owner) return false
    const raw = localStorage.getItem(name)
    if (!raw || raw.startsWith(ENC_PREFIX)) return false
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.state)) return false
    const state = parsed.state
    return mapFields.some((field) => {
      const map = state[field]
      return isPlainRecord(map) && Object.prototype.hasOwnProperty.call(map, owner)
    })
  } catch {
    return false
  }
}

export function isEncryptedScopedBlob(name: string, owner: string): boolean {
  try {
    return !!owner && !!localStorage.getItem(`${name}::${owner}`)?.startsWith(ENC_PREFIX)
  } catch {
    return false
  }
}

/**
 * Migra una tantum la slice di `owner` dal record legacy unscoped `name` verso
 * `${name}::${owner}` cifrato AES-GCM, senza attendere una modifica utente.
 * Rimuove `owner` dal chiaro solo dopo che il blob `enc:` è persistito (PRIV-11).
 */
export function encryptLegacySliceIfAbsent(
  name: string,
  owner: string,
  serializedValue: string,
  mapFields: readonly string[],
): void {
  try {
    if (!owner || useAuthStore.getState().publicKey !== owner) return
    const scoped = `${name}::${owner}`
    if (isEncryptedScopedBlob(name, owner)) {
      pruneLegacyOwnerSlice(name, owner, mapFields)
      return
    }
    const key = getDbKey()
    if (!key || !useAtRestStore.getState().richiesta || atRestWritesPaused(owner)) return
    if (localStorage.getItem(scoped) != null) return
    const legacy = localStorage.getItem(name)
    if (!legacy || legacy.startsWith(ENC_PREFIX)) return
    if (!legacyHasOwnerSlice(name, owner, mapFields)) return
    const version = revisions.get(scoped) ?? 0
    void trackAtRestWrite(owner, async () => {
      const encrypted = await encryptValue(serializedValue, key)
      if (
        useAuthStore.getState().publicKey !== owner ||
        getDbKey() !== key ||
        !useAtRestStore.getState().richiesta ||
        atRestWritesPaused(owner) ||
        (revisions.get(scoped) ?? 0) !== version ||
        localStorage.getItem(scoped) != null ||
        localStorage.getItem(name) !== legacy
      ) return
      localStorage.setItem(scoped, encrypted)
      pruneLegacyOwnerSlice(name, owner, mapFields)
    }).catch(() => {})
  } catch {
    /* storage non disponibile o modalità privata */
  }
}
