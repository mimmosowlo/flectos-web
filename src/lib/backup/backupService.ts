// Orchestrazione del backup/restore (Fase 2 + interop web↔Android). Cuce insieme:
// dump Dexie+store → snapshot CANONICO v2 → cifratura AES-GCM con la chiave
// canonica del Drive → upload Blossom → puntatore NIP-78 → cleanup del blob
// vecchio; e il restore inverso. Tutto client-side, consumer del server Blossom.
//
// CHIAVE: si usa la DB-key CANONICA del Drive (resolveDriveDbKey, escrow-first:
// identica per tutti i metodi di login e, soprattutto, IDENTICA su web e Android
// per la stessa identità). Un backup creato sul web è così decifrabile dall'app
// e viceversa. Fallback alla chiave di sessione se la canonica non è ottenibile
// ora (offline): quei backup restano ripristinabili via multi-key al restore.
//
// FORMATO: canonico v2 (lib/backup/canonical.ts), platform-neutral. Il restore
// riconosce anche il v1 legacy del web (stessa piattaforma) e RIFIUTA in modo
// pulito il v1 dell'altra piattaforma, mai un errore criptico, mai un wipe.

import { bytesToHex } from '@noble/hashes/utils.js'
import {
  CANONICAL_FORMAT_VERSION,
  buildCanonicalSnapshot,
  validateCanonicalSnapshot,
  detectBackupShape,
  encryptCanonicalJson,
  decryptCanonicalJson,
  type CanonicalSnapshot,
} from './canonical'
import { validateSnapshot } from './snapshot'
import { publishBackupPointer, fetchBackupPointer, type BackupPointer } from './pointer'
import { restoreTables, dumpCanonicalTables, restoreCanonicalTables, getAllReactions, DB_SCHEMA_VERSION } from '../db/database'
import { useReactionStore } from '../../store/reactionStore'

async function sha256HexAsync(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return bytesToHex(new Uint8Array(digest))
}
import { dumpCanonicalStores, mergeCanonicalStores } from './storesBackup'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { getDbKey } from '../crypto/keys'
import { resolveDriveDbKey } from '../drive/driveDbKey'
import { useAuthStore, type LoginMethod } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { t } from '../../i18n'

// Content-Type marker: aiuta a riconoscere i blob di backup nella UI "gestisci
// storage" (la discovery vera è il puntatore §3).
const BACKUP_BLOB_TYPE = 'application/vnd.flectos.backup'

function promptKey(pubkey: string): string {
  return `flectos-backup-prompt:${pubkey.slice(0, 16).toLowerCase()}`
}

/** Ultimo sha256 di backup già ripristinato, creato o ignorato su questo dispositivo. */
export function getBackupPromptHandled(pubkey: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(promptKey(pubkey)) : null
  } catch {
    return null
  }
}

export function markBackupPromptHandled(pubkey: string, sha256Hex: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(promptKey(pubkey), sha256Hex.toLowerCase())
  } catch { /* ignore storage quota/privacy errors */ }
}

/** Server Blossom per il backup: la STESSA setting dei media (default Flectos),
 *  così storage media e backup sono unificati e cambiabili in un solo posto. */
export function defaultBackupServer(): string {
  return useSettingsStore.getState().blossomServer
}

/** Cancellare il blob vecchio? Solo se esiste ed è un hash DIVERSO dal nuovo
 * (ri-backup identico = stesso hash = niente da cancellare). PURO. */
export function shouldCleanupOldBlob(oldHash: string | null | undefined, newHash: string): boolean {
  return !!oldHash && oldHash.toLowerCase() !== newHash.toLowerCase()
}

export interface BackupResult {
  sha256: string
  size: number
}

/** Esegue un backup completo in formato canonico v2. Lancia se non autenticato
 *  o chiave assente. */
export async function doBackup(server: string = defaultBackupServer()): Promise<BackupResult> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  // Chiave canonica (escrow-first) → stessa chiave sul web e sull'app Android.
  const key = (await resolveDriveDbKey()) ?? getDbKey()
  if (!key) throw new Error(t('backup.error.keyMissing'))

  const dbTables = await dumpCanonicalTables()
  const storeTables = dumpCanonicalStores(publicKey)
  const snapshot = buildCanonicalSnapshot({
    pubkey: publicKey,
    dbVersion: DB_SCHEMA_VERSION,
    platform: 'web',
    tables: { ...dbTables, ...storeTables },
  })
  const bytes = await encryptCanonicalJson(snapshot, key)
  const hash = await sha256HexAsync(bytes)
  const size = bytes.length

  // Puntatore precedente (per il cleanup) PRIMA di sovrascriverlo.
  const old = await fetchBackupPointer(publicKey, loginMethod)

  const file = new File([bytes as BlobPart], 'flectos-backup', { type: BACKUP_BLOB_TYPE })
  await uploadBlobBlossom(file, server, loginMethod, undefined, { precomputedSha256: hash })

  await publishBackupPointer(
    publicKey,
    { sha256: hash, server, size, createdAt: snapshot.createdAt, dbVersion: snapshot.dbVersion, formatVersion: CANONICAL_FORMAT_VERSION },
    loginMethod,
  )

  // Cleanup best-effort del blob vecchio (non deve far fallire un backup riuscito).
  if (old && shouldCleanupOldBlob(old.sha256, hash)) {
    deleteBlobBlossom(old.sha256, old.server, loginMethod).catch(() => {})
  }
  markBackupPromptHandled(publicKey, hash)

  return { sha256: hash, size }
}

export interface RestoreResult {
  restored: boolean
  reason?: string
  counts?: { messages: number; groups: number; groupMembers: number; groupKeys: number; metadata: number }
}

/**
 * Re-key di convergenza: il restore ha decifrato con una chiave LEGACY ma la
 * chiave canonica è disponibile → ripubblica lo STESSO snapshot cifrato con la
 * canonica, così i restore futuri (web o Android) convergono. Best-effort: il
 * restore è già avvenuto, un errore qui non deve propagarsi. Mai overwrite
 * distruttivi: il blob vecchio si cancella SOLO dopo il nuovo puntatore.
 */
async function rekeyCanonical(
  snapshot: CanonicalSnapshot,
  canonicalKey: CryptoKey,
  oldPointer: BackupPointer,
  loginMethod: LoginMethod,
): Promise<void> {
  const { publicKey } = useAuthStore.getState()
  if (!publicKey) return
  const bytes = await encryptCanonicalJson(snapshot, canonicalKey)
  const hash = await sha256HexAsync(bytes)
  if (hash.toLowerCase() === oldPointer.sha256.toLowerCase()) return
  const server = oldPointer.server
  const file = new File([bytes as BlobPart], 'flectos-backup', { type: BACKUP_BLOB_TYPE })
  await uploadBlobBlossom(file, server, loginMethod, undefined, { precomputedSha256: hash })
  await publishBackupPointer(
    publicKey,
    { sha256: hash, server, size: bytes.length, createdAt: snapshot.createdAt, dbVersion: snapshot.dbVersion, formatVersion: CANONICAL_FORMAT_VERSION },
    loginMethod,
  )
  if (shouldCleanupOldBlob(oldPointer.sha256, hash)) {
    deleteBlobBlossom(oldPointer.sha256, oldPointer.server, loginMethod).catch(() => {})
  }
}

/**
 * Ripristina dal backup più recente. Non distruttivo (merge add-only sulle
 * tabelle conversazionali + upsert sui metadati, parità Android). Ritorna
 * `restored:false` con `reason` sui casi gestiti invece di lanciare, così la UI
 * mostra un messaggio chiaro. Ragioni previste:
 *  - no_backup: nessun puntatore;
 *  - unsupported_version: formato PIÙ NUOVO di questo client (aggiornare l'app);
 *  - foreign_legacy: backup v1 creato dall'ALTRA piattaforma (creare un nuovo
 *    backup aggiornato dalla piattaforma di origine);
 *  - decrypt_failed: nessuna chiave candidata decifra il blob;
 *  - pubkey_mismatch / bad_tables / not_object / unknown_format / hash_mismatch /
 *    download_<status>: validazione/integrità.
 */
export async function doRestore(): Promise<RestoreResult> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')

  const pointer = await fetchBackupPointer(publicKey, loginMethod)
  if (!pointer) return { restored: false, reason: 'no_backup' }
  // Rifiuto pulito in anticipo: il puntatore dichiara un formato più nuovo.
  if (pointer.formatVersion > CANONICAL_FORMAT_VERSION) {
    return { restored: false, reason: 'unsupported_version' }
  }

  const res = await fetch(`${pointer.server.replace(/\/+$/, '')}/${pointer.sha256}`)
  if (!res.ok) return { restored: false, reason: `download_${res.status}` }
  const bytes = new Uint8Array(await res.arrayBuffer())

  // Integrità: l'hash deve combaciare col puntatore (il server lo garantisce già).
  if (await sha256HexAsync(bytes) !== pointer.sha256) return { restored: false, reason: 'hash_mismatch' }

  // Candidate key: PRIMA la canonica (Drive, escrow-first, quella dei backup
  // interop), POI la chiave di sessione (backup v1/pre-convergenza). Ordine e
  // fallback sono il meccanismo di recovery dei backup cifrati con chiavi legacy.
  const canonicalKey = await resolveDriveDbKey()
  const sessionKey = getDbKey()
  const candidates: { key: CryptoKey; canonical: boolean }[] = []
  if (canonicalKey) candidates.push({ key: canonicalKey, canonical: true })
  if (sessionKey && sessionKey !== canonicalKey) candidates.push({ key: sessionKey, canonical: false })
  if (candidates.length === 0) throw new Error(t('backup.error.restoreKeyMissing'))

  for (const c of candidates) {
    let obj: unknown
    try {
      obj = await decryptCanonicalJson(bytes, c.key)
    } catch {
      continue // chiave errata o blob corrotto: prova la prossima candidata
    }

    const shape = detectBackupShape(obj)

    if (shape === 'canonical-v2') {
      const v = validateCanonicalSnapshot(obj, publicKey)
      if (!v.ok) return { restored: false, reason: v.reason }
      const snap = v.snapshot
      await restoreCanonicalTables({
        messages: snap.tables.messages,
        groups: snap.tables.groups,
        group_members: snap.tables.group_members,
        group_keys: snap.tables.group_keys,
        calls: snap.tables.calls,
        reactions: snap.tables.reactions,
      })
      mergeCanonicalStores(publicKey, snap.tables)
      const hydratedReactions = await getAllReactions().catch(() => [])
      if (hydratedReactions.length > 0 && useAuthStore.getState().publicKey === publicKey) {
        useReactionStore.getState().hydrate(hydratedReactions)
      }
      markBackupPromptHandled(publicKey, pointer.sha256)
      if (!c.canonical && canonicalKey) {
        await rekeyCanonical(snap, canonicalKey, pointer, loginMethod).catch(() => { /* best-effort */ })
      }
      const metadata =
        (snap.tables.contacts?.length ?? 0) + (snap.tables.profiles?.length ?? 0) +
        (snap.tables.blocked_users?.length ?? 0) + (snap.tables.deleted_messages?.length ?? 0) +
        (snap.tables.ephemeral_timers?.length ?? 0) + (snap.tables.saved_contacts?.length ?? 0) +
        (snap.tables.hidden_messages?.length ?? 0) + (snap.tables.calls?.length ?? 0) +
        (snap.tables.pinned_messages?.length ?? 0) + (snap.tables.reactions?.length ?? 0)
      return {
        restored: true,
        counts: {
          messages: snap.tables.messages.length,
          groups: snap.tables.groups.length,
          groupMembers: snap.tables.group_members.length,
          groupKeys: snap.tables.group_keys.length,
          metadata,
        },
      }
    }

    if (shape === 'legacy-web-v1') {
      // v1 del web (stessa piattaforma): righe AS-IS come salvate (campi at-rest
      // "enc:" inclusi), il percorso storico, invariato.
      const v = validateSnapshot(obj, publicKey)
      if (!v.ok) return { restored: false, reason: v.reason }
      await restoreTables(v.snapshot.tables)
      markBackupPromptHandled(publicKey, pointer.sha256)
      return {
        restored: true,
        counts: {
          messages: v.snapshot.tables.messages.length,
          groups: v.snapshot.tables.groups.length,
          groupMembers: v.snapshot.tables.groupMembers.length,
          groupKeys: v.snapshot.tables.groupKeys.length,
          metadata: 0,
        },
      }
    }

    if (shape === 'legacy-android-v1') {
      // Il v1 dell'altra piattaforma ha righe/nomi incompatibili: rifiuto pulito.
      return { restored: false, reason: 'foreign_legacy' }
    }

    return { restored: false, reason: 'unknown_format' }
  }

  return { restored: false, reason: 'decrypt_failed' }
}
