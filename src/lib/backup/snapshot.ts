// Snapshot cifrato del DB per il backup multi-device (Fase 2). PURO e testabile:
// serializza le tabelle Dexie in un oggetto, lo cifra AES-GCM con la DB-key
// (stessa che cifra i messaggi), e viceversa. Il server Blossom riceve solo il
// blob binario opaco (IV || ciphertext) — mai plaintext (Classe A).
// Spec: design interno Fase 2 (backup & sync) §1.

// Versione del FORMATO di backup (indipendente da dbVersion dello schema Dexie).
export const BACKUP_FORMAT_VERSION = 1

export interface BackupSnapshot {
  v: number // BACKUP_FORMAT_VERSION
  dbVersion: number // versione schema Dexie (compat al restore)
  pubkey: string // owner, hex64 (sanity check al restore)
  createdAt: number // epoch sec
  tables: {
    messages: unknown[]
    groups: unknown[]
    groupMembers: unknown[]
    groupKeys: unknown[]
  }
}

export interface SnapshotInput {
  pubkey: string
  dbVersion: number
  createdAt?: number
  messages: unknown[]
  groups: unknown[]
  groupMembers: unknown[]
  groupKeys: unknown[]
}

/** Costruisce l'oggetto snapshot dalle righe grezze delle tabelle. PURO. */
export function buildSnapshot(input: SnapshotInput): BackupSnapshot {
  return {
    v: BACKUP_FORMAT_VERSION,
    dbVersion: input.dbVersion,
    pubkey: input.pubkey.toLowerCase(),
    createdAt: input.createdAt ?? Math.floor(Date.now() / 1000),
    tables: {
      messages: input.messages,
      groups: input.groups,
      groupMembers: input.groupMembers,
      groupKeys: input.groupKeys,
    },
  }
}

const IV_LEN = 12

/**
 * Cifra lo snapshot con la DB-key (AES-GCM). Output = IV(12) || ciphertext, byte
 * grezzi pronti per l'upload come blob binario. Stesso schema di encryptedStorage.
 */
export async function encryptSnapshot(snapshot: BackupSnapshot, key: CryptoKey): Promise<Uint8Array> {
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot))
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  const out = new Uint8Array(IV_LEN + ct.byteLength)
  out.set(iv, 0)
  out.set(new Uint8Array(ct), IV_LEN)
  return out
}

/**
 * Decifra i byte del backup nello snapshot. Lancia se la chiave è errata o il
 * blob è manomesso (AES-GCM autentica) o il JSON non è valido.
 */
export async function decryptSnapshot(bytes: Uint8Array, key: CryptoKey): Promise<BackupSnapshot> {
  if (bytes.length <= IV_LEN) throw new Error('backup blob troppo corto')
  const iv = bytes.slice(0, IV_LEN)
  const ct = bytes.slice(IV_LEN)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return JSON.parse(new TextDecoder().decode(pt)) as BackupSnapshot
}

export type ValidateResult =
  | { ok: true; snapshot: BackupSnapshot }
  | { ok: false; reason: string }

/**
 * Valida uno snapshot decifrato PRIMA di ripopolare il DB: formato supportato,
 * owner corretto (evita di ripristinare il backup di un'altra identità), tabelle
 * presenti. PURO.
 */
export function validateSnapshot(s: unknown, expectedPubkey: string): ValidateResult {
  if (!s || typeof s !== 'object') return { ok: false, reason: 'not_object' }
  const snap = s as Partial<BackupSnapshot>
  if (snap.v !== BACKUP_FORMAT_VERSION) return { ok: false, reason: 'unsupported_version' }
  if (typeof snap.pubkey !== 'string' || snap.pubkey.toLowerCase() !== expectedPubkey.toLowerCase()) {
    return { ok: false, reason: 'pubkey_mismatch' }
  }
  const t = snap.tables
  if (!t || !Array.isArray(t.messages) || !Array.isArray(t.groups) || !Array.isArray(t.groupMembers) || !Array.isArray(t.groupKeys)) {
    return { ok: false, reason: 'bad_tables' }
  }
  return { ok: true, snapshot: snap as BackupSnapshot }
}
