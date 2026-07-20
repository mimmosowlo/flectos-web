// Orchestrazione del backup/restore (Fase 2). Cuce insieme: dump Dexie → snapshot
// cifrato → upload Blossom → puntatore NIP-78 → cleanup del blob vecchio; e il
// restore inverso. Tutto client-side, consumer del server Blossom.
// Spec: design interno Fase 2 (backup & sync) §4.
//
// LIMITE v1 (documentato in UI): il backup è cifrato con getDbKey(). Il restore
// cross-device funziona solo se la chiave è la stessa — vero per login seed-derived
// (nsec/generated: stessa nsec = stessa chiave), NON per signer remoti (chiave
// random per-device). Con signer esterno il backup resta same-device.

import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { buildSnapshot, encryptSnapshot, decryptSnapshot, validateSnapshot } from './snapshot'
import { publishBackupPointer, fetchBackupPointer } from './pointer'
import { dumpAllTables, restoreTables, DB_SCHEMA_VERSION } from '../db/database'
import { uploadBlobBlossom, deleteBlobBlossom } from '../nostr/blossom'
import { getDbKey } from '../crypto/keys'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'

// Content-Type marker: aiuta a riconoscere i blob di backup nella UI "gestisci
// storage" (la discovery vera è il puntatore §3).
const BACKUP_BLOB_TYPE = 'application/vnd.flectos.backup'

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

/** Esegue un backup completo. Lancia se non autenticato o chiave assente. */
export async function doBackup(server: string = defaultBackupServer()): Promise<BackupResult> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  const key = getDbKey()
  if (!key) throw new Error('Backup non disponibile: chiave di cifratura non presente.')

  const tables = await dumpAllTables()
  const snapshot = buildSnapshot({ pubkey: publicKey, dbVersion: DB_SCHEMA_VERSION, ...tables })
  const bytes = await encryptSnapshot(snapshot, key)
  const hash = bytesToHex(sha256(bytes))
  const size = bytes.length

  // Puntatore precedente (per il cleanup) PRIMA di sovrascriverlo.
  const old = await fetchBackupPointer(publicKey, loginMethod)

  const file = new File([bytes as BlobPart], 'flectos-backup', { type: BACKUP_BLOB_TYPE })
  await uploadBlobBlossom(file, server, loginMethod)

  await publishBackupPointer(
    publicKey,
    { sha256: hash, server, size, createdAt: snapshot.createdAt, dbVersion: snapshot.dbVersion },
    loginMethod,
  )

  // Cleanup best-effort del blob vecchio (non deve far fallire un backup riuscito).
  if (old && shouldCleanupOldBlob(old.sha256, hash)) {
    deleteBlobBlossom(old.sha256, old.server, loginMethod).catch(() => {})
  }

  return { sha256: hash, size }
}

export interface RestoreResult {
  restored: boolean
  reason?: string
  counts?: { messages: number; groups: number; groupMembers: number; groupKeys: number }
}

/**
 * Ripristina dal backup più recente. Non distruttivo (bulkPut = merge). Ritorna
 * `restored:false` con `reason` sui casi gestiti (nessun backup, download/decrypt
 * falliti, owner errato) invece di lanciare, così la UI mostra un messaggio chiaro.
 */
export async function doRestore(): Promise<RestoreResult> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  const key = getDbKey()
  if (!key) throw new Error('Restore non disponibile: chiave di cifratura non presente.')

  const pointer = await fetchBackupPointer(publicKey, loginMethod)
  if (!pointer) return { restored: false, reason: 'no_backup' }

  const res = await fetch(`${pointer.server.replace(/\/+$/, '')}/${pointer.sha256}`)
  if (!res.ok) return { restored: false, reason: `download_${res.status}` }
  const bytes = new Uint8Array(await res.arrayBuffer())

  // Integrità: l'hash deve combaciare col puntatore (il server lo garantisce già).
  if (bytesToHex(sha256(bytes)) !== pointer.sha256) return { restored: false, reason: 'hash_mismatch' }

  let snapshot
  try {
    snapshot = await decryptSnapshot(bytes, key)
  } catch {
    // Chiave diversa (device con signer remoto) o blob corrotto.
    return { restored: false, reason: 'decrypt_failed' }
  }

  const v = validateSnapshot(snapshot, publicKey)
  if (!v.ok) return { restored: false, reason: v.reason }

  await restoreTables(v.snapshot.tables)
  return {
    restored: true,
    counts: {
      messages: v.snapshot.tables.messages.length,
      groups: v.snapshot.tables.groups.length,
      groupMembers: v.snapshot.tables.groupMembers.length,
      groupKeys: v.snapshot.tables.groupKeys.length,
    },
  }
}
