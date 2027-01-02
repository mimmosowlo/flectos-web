// FORMATO CANONICO del backup (v2), condiviso byte-per-byte col web e con
// l'app Android (BackupSnapshot.kt / BackupRepository.kt). Regola IDENTICA sui
// due client: qualunque modifica qui DEVE essere specchiata su Android.
//
// v1 era divergente: Android avvolgeva in {formatVersion, snapshot:{tables:
// Map<String,List<stringaJSON>>}} con nomi Room snake_case; il web serializzava
// {v, dbVersion, pubkey, createdAt, tables:{...camelCase...}} SENZA wrapper e
// con righe ancora cifrate at-rest ("enc:..."). Un backup dell'una era
// illeggibile per l'altra. v2 definisce UN formato platform-neutral:
//
//   {
//     "format": "flectos/backup",
//     "formatVersion": 2,
//     "pubkey": "<hex64 lowercase>",
//     "createdAt": <epoch sec>,
//     "platform": "web" | "android",   // provenienza, solo diagnostica
//     "dbVersion": <int>,              // schema locale della piattaforma ORIGINE
//     "tables": { <nome canonico snake_case>: [ <riga oggetto> ] }
//   }
//
// Le righe sono PLAINTEXT (il web decifra i campi at-rest PRIMA di esportare e
// ri-cifra al restore; Android vive già in chiaro dentro SQLCipher): il blob è
// l'unico strato cifrato (AES-GCM, chiave canonica del Drive, vedi report).
// I nomi campo delle righe sono camelCase, identici sui due client.

export const CANONICAL_FORMAT = 'flectos/backup'
export const CANONICAL_FORMAT_VERSION = 2

// Nomi canonici delle tabelle (snake_case, come i nomi Room su Android).
// Parità Android: BackupSnapshot.CANONICAL_TABLES.
export const CANONICAL_TABLES = [
  'messages',
  'contacts',
  'profiles',
  'groups',
  'group_members',
  'group_keys',
  'blocked_users',
  'deleted_messages',
  'ephemeral_timers',
  'saved_contacts',
  'hidden_messages',
  'calls',
  'pinned_messages',
  'reactions',
] as const
export type CanonicalTableName = (typeof CANONICAL_TABLES)[number]

// --- Schema di riga canonico (campo-per-campo, identico su web e Android) ---

export interface CanonicalMessage {
  id: string
  conversationId: string
  senderPubkey: string
  content: string
  createdAt: number
  isOwn: boolean
  mediaUrl?: string
  mediaType?: string
  mediaKey?: string
  mediaNonce?: string
  mediaHash?: string
  mediaMime?: string
  mediaName?: string
  mediaSize?: number
  rumorId?: string
  replyToId?: string
  replyToContent?: string
  replyToIsOwn?: boolean
  groupId?: string
  expiresAt?: number
  // Escluso dal formato canonico: `sendState` (web) è stato transitorio di
  // outbox locale, non ha colonna su Android e non deve sopravvivere al backup.
}

export interface CanonicalContact {
  pubkey: string
  nickname: string
}

export interface CanonicalProfile {
  pubkey: string
  name?: string
  displayName?: string // web NostrProfile.display_name ↔ canonico displayName
  picture?: string
  about?: string
  nip05?: string
  nip05Verified?: boolean
  nip05VerifiedAt?: number
  fetchedAt?: number
}

export interface CanonicalGroup {
  groupId: string
  name: string
  picture?: string
  groupType: string // "small" | "large"
  access: string // "closed" | "open"
  myRole: string // "admin" | "member"
  createdAt: number
  lastMessageAt: number
  unreadCount: number
  removed?: boolean
  membersProvisional?: boolean
  // FL-03: gruppo Tipo A da sconosciuto, non ancora confermato dal titolare. Va
  // nel formato canonico perché è uno STATO DI SICUREZZA: se il backup lo
  // perdesse, un ripristino lo farebbe apparire confermato e restituirebbe
  // autorità a un admin mai accettato. Opzionale: i backup vecchi restano
  // leggibili (campo assente = confermato, come prima del fix).
  unconfirmed?: boolean
  pendingRoster?: {
    senderPubkey: string
    createdAt: number
    members: { pubkey: string; role: 'admin' | 'member' }[]
    removed?: boolean
  }
  keyVersion?: number // web lo persiste sul gruppo; Android lo deriva da group_keys
}

export interface CanonicalGroupMember {
  groupId: string
  pubkey: string
  role: string // "admin" | "member"
  addedAt: number
}

export interface CanonicalGroupKey {
  groupId: string
  keyVersion: number
  keyHex: string
  receivedAt?: number // solo Android; il web lo ignora
}

export interface CanonicalBlockedUser {
  pubkey: string
  blockedAt?: number // il web non ha timestamp: 0/assente
}

export interface CanonicalDeletedMessage {
  rumorId: string
  deleterPubkey: string
}

export interface CanonicalEphemeralTimer {
  peerPubkey: string
  seconds: number
  updatedAt: number
}

export interface CanonicalSavedContact {
  pubkey: string
  savedAt?: number // il web non ha timestamp: 0/assente
}

export interface CanonicalHiddenMessage {
  messageId: string
  ownerPubkey: string
}

export interface CanonicalCallRecord {
  callId: string
  conversationId: string
  peerPubkey: string
  direction: 'in' | 'out'
  outcome: 'answered' | 'missed' | 'declined' | 'cancelled' | 'failed'
  media: 'voice' | 'video'
  startedAt: number
  durationSec: number
  relayUsed: boolean
  addressExposed?: boolean
}

export interface CanonicalPinnedMessage {
  conversationId: string
  targetId: string
  pinned: boolean
  updatedAt: number
  pinnedBy: string
}

export interface CanonicalReaction {
  rumorId: string
  context: string
  senderPubkey: string
  emoji: string
  ts: number
}

export interface CanonicalTables {
  messages: CanonicalMessage[]
  contacts?: CanonicalContact[]
  profiles?: CanonicalProfile[]
  groups: CanonicalGroup[]
  group_members: CanonicalGroupMember[]
  group_keys: CanonicalGroupKey[]
  blocked_users?: CanonicalBlockedUser[]
  deleted_messages?: CanonicalDeletedMessage[]
  ephemeral_timers?: CanonicalEphemeralTimer[]
  saved_contacts?: CanonicalSavedContact[]
  hidden_messages?: CanonicalHiddenMessage[]
  calls?: CanonicalCallRecord[]
  pinned_messages?: CanonicalPinnedMessage[]
  reactions?: CanonicalReaction[]
}

export interface CanonicalSnapshot {
  format: typeof CANONICAL_FORMAT
  formatVersion: typeof CANONICAL_FORMAT_VERSION
  pubkey: string
  createdAt: number
  platform: 'web' | 'android'
  dbVersion: number
  tables: CanonicalTables
}

export interface CanonicalInput {
  pubkey: string
  dbVersion: number
  platform: 'web' | 'android'
  createdAt?: number
  tables: CanonicalTables
}

/** Costruisce lo snapshot canonico v2. PURO. */
export function buildCanonicalSnapshot(input: CanonicalInput): CanonicalSnapshot {
  return {
    format: CANONICAL_FORMAT,
    formatVersion: CANONICAL_FORMAT_VERSION,
    pubkey: input.pubkey.toLowerCase(),
    createdAt: input.createdAt ?? Math.floor(Date.now() / 1000),
    platform: input.platform,
    dbVersion: input.dbVersion,
    tables: input.tables,
  }
}

// --- Validazione ---

export type CanonicalValidateResult =
  | { ok: true; snapshot: CanonicalSnapshot }
  | { ok: false; reason: string }

/**
 * Valida un oggetto decifrato come snapshot canonico v2 PRIMA di toccare il DB.
 * Rifiuto pulito, mai wipe: versioni più nuove → 'unsupported_version' (aggiorna
 * l'app), owner diverso → 'pubkey_mismatch', struttura assente → 'bad_tables'.
 * Le tabelle di metadati sono opzionali (un backup Android v2 le ha tutte, un
 * backup web v2 pure, ma un produttore futuro può ometterne). PURO.
 */
export function validateCanonicalSnapshot(s: unknown, expectedPubkey: string): CanonicalValidateResult {
  if (!s || typeof s !== 'object') return { ok: false, reason: 'not_object' }
  const snap = s as Record<string, unknown>
  if (snap.format !== CANONICAL_FORMAT) return { ok: false, reason: 'unknown_format' }
  if (typeof snap.formatVersion !== 'number' || snap.formatVersion !== CANONICAL_FORMAT_VERSION) {
    return { ok: false, reason: 'unsupported_version' }
  }
  if (typeof snap.pubkey !== 'string' || snap.pubkey.toLowerCase() !== expectedPubkey.toLowerCase()) {
    return { ok: false, reason: 'pubkey_mismatch' }
  }
  const t = snap.tables as Record<string, unknown> | undefined
  if (!t || typeof t !== 'object') return { ok: false, reason: 'bad_tables' }
  // Le 4 tabelle conversazionali sono obbligatorie (anche se vuote).
  for (const name of ['messages', 'groups', 'group_members', 'group_keys'] as const) {
    if (!Array.isArray(t[name])) return { ok: false, reason: 'bad_tables' }
  }
  // Le tabelle opzionali, se presenti, devono essere array.
  for (const name of ['contacts', 'profiles', 'blocked_users', 'deleted_messages', 'ephemeral_timers', 'saved_contacts', 'hidden_messages', 'calls', 'pinned_messages', 'reactions'] as const) {
    if (t[name] != null && !Array.isArray(t[name])) return { ok: false, reason: 'bad_tables' }
  }
  return { ok: true, snapshot: s as CanonicalSnapshot }
}

// --- Riconoscimento dei formati (per il restore multi-versione) ---

export type BackupShape = 'canonical-v2' | 'legacy-web-v1' | 'legacy-android-v1' | 'unknown'

/**
 * Riconosce il formato di un payload decifrato. PURO.
 * - canonical-v2: marker "format" + formatVersion (oggetto valido poi da validare);
 * - legacy-android-v1: envelope {formatVersion, snapshot:{...}} (Room snake_case,
 *   righe = stringhe JSON);
 * - legacy-web-v1: {v:1, tables:{messages,groups,groupMembers,groupKeys}} flat.
 * 'unknown' → rifiuto pulito a monte.
 */
export function detectBackupShape(obj: unknown): BackupShape {
  if (!obj || typeof obj !== 'object') return 'unknown'
  const o = obj as Record<string, unknown>
  if (o.format === CANONICAL_FORMAT && typeof o.formatVersion === 'number') return 'canonical-v2'
  if (o.snapshot && typeof o.snapshot === 'object') return 'legacy-android-v1'
  if (typeof o.v === 'number' && o.tables && typeof o.tables === 'object') return 'legacy-web-v1'
  return 'unknown'
}

/** True se il payload è un formato legacy v1 creato dall'ALTRA piattaforma. */
export function isForeignLegacy(shape: BackupShape, self: 'web' | 'android'): boolean {
  if (self === 'web') return shape === 'legacy-android-v1'
  return shape === 'legacy-web-v1'
}

// --- Cifratura del payload canonico ---

const IV_LEN = 12

/**
 * Cifra un oggetto canonico (JSON) con AES-GCM. Output = IV(12) || ciphertext:
 * STESSO schema byte-per-byte di snapshot.ts/DriveCrypto, leggibile da Android.
 */
export async function encryptCanonicalJson(snapshot: CanonicalSnapshot, key: CryptoKey): Promise<Uint8Array> {
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot))
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  const out = new Uint8Array(IV_LEN + ct.byteLength)
  out.set(iv, 0)
  out.set(new Uint8Array(ct), IV_LEN)
  return out
}

/**
 * Decifra i byte in un oggetto JSON grezzo (la validazione avviene DOPO, a
 * parte: il chiamante decide se è v2 canonico o v1 legacy). Lancia se la chiave
 * è errata o il blob è manomesso (AES-GCM autentica).
 */
export async function decryptCanonicalJson(bytes: Uint8Array, key: CryptoKey): Promise<unknown> {
  if (bytes.length <= IV_LEN) throw new Error('backup blob troppo corto')
  const iv = bytes.slice(0, IV_LEN)
  const ct = bytes.slice(IV_LEN)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return JSON.parse(new TextDecoder().decode(pt))
}
