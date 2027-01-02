import Dexie, { type Table } from 'dexie'
import {messageTime,compareCursor} from '../chat/messageOrder'
import type { DecryptedMessage, Group, GroupKey, GroupRole, PendingGroupInvite } from '../../types/nostr'
import { getDbKey } from '../crypto/keys'
import { registerRehydrate } from '../crypto/dbKeyEvents'
import { deriveConversation, indexMessages, refreshConversation, readHistoryPage, type HistoryQuery, type HistoryPage, type MessageMeta, type ConversationMeta, type HistoryState } from './messageHistory'
import { planMemberListReplace } from '../nostr/groupMembershipTrust'
import type { CanonicalMessage, CanonicalGroup, CanonicalGroupMember, CanonicalGroupKey, CanonicalCallRecord, CanonicalReaction } from '../backup/canonical'
import { mergeCallRecord, callRecordsEqual, sanitizeCallRecord, type CallRecord } from '../calls/callHistory'
// FL-06 (audit 2026-09-21): senza chiave at-rest e senza consenso esplicito al
// chiaro, le scritture si RINVIANO invece di finire in IndexedDB in chiaro.
import { atRestWriteMode, deferWrite, cancelDeferredWrites, dropDeferredWrites, atRestWritesPaused, trackAtRestWrite } from './atRestPolicy'
import { useAtRestStore } from '../../store/atRestStore'
import { useAuthStore } from '../../store/authStore'

// Prefisso che distingue i campi cifrati AES-GCM da quelli legacy in chiaro.
// Formato: "enc:" + base64(IV[12] || ciphertext)
const ENC_PREFIX = 'enc:'

// Tipi DB per le tabelle di gruppo (senza il campo members che è in tabella separata)
type GroupRecord = Omit<Group, 'members'>
interface GroupMemberRecord {
  groupId: string
  pubkey: string
  role: GroupRole
  addedAt: number
}
type GroupKeyRecord = GroupKey
type PendingGroupInviteRecord = PendingGroupInvite

export interface DraftRecord {
  key: string
  content: string
  updatedAt: number
}

export interface ReactionRecord {
  rumorId: string
  context: string
  senderPubkey: string
  emoji: string
  ts: number
}

export class NostrDB extends Dexie {
  messages!: Table<DecryptedMessage, string>
  groups!: Table<GroupRecord, string>
  groupMembers!: Table<GroupMemberRecord, [string, string]>
  groupKeys!: Table<GroupKeyRecord, [string, number]>
  pendingGroupInvites!: Table<PendingGroupInviteRecord, [string, string]>
  calls!: Table<CallRecord, string>
  messageMeta!: Table<MessageMeta, string>
  conversationMeta!: Table<ConversationMeta, string>
  historyState!: Table<HistoryState, string>
  drafts!: Table<DraftRecord, string>
  reactions!: Table<ReactionRecord, [string, string, string]>

  constructor(name: string) {
    super(name)
    this.version(1).stores({
      messages: 'id, conversationId, senderPubkey, createdAt'
    })
    // v2: aggiunge indice su rumorId per lookup efficiente delle reply
    this.version(2).stores({
      messages: 'id, conversationId, senderPubkey, createdAt, rumorId'
    })
    // v3: aggiunge tabelle di gruppo e indice groupId su messages
    this.version(3).stores({
      messages: 'id, conversationId, senderPubkey, createdAt, rumorId, groupId',
      groups: 'groupId, lastMessageAt',
      groupMembers: '[groupId+pubkey], groupId',
      groupKeys: '[groupId+keyVersion], groupId'
    })
    // v4: inviti di gruppo in attesa di consenso esplicito (fix group-key injection)
    this.version(4).stores({
      pendingGroupInvites: '[groupId+senderPubkey], groupId'
    })
    // v5: storico chiamate (NIP-AC). Chiave primaria callId, indice su
    // conversationId per la lista in chat e su startedAt per l'ordinamento.
    // Tabella LOCALE: fuori dal backup di proposito (il formato canonico v2 è
    // condiviso con Android, che le chiamate non ce l'ha ancora, vedi
    // lib/calls/callHistory.ts). Le tabelle nel dump sono elencate a mano, quindi
    // non ci finisce da sola.
    this.version(5).stores({
      calls: 'callId, conversationId, startedAt'
    })
    // Content-free local index. Rebuild resumes in bounded batches on ready.
    this.version(6).stores({
      messages: 'id, conversationId, senderPubkey, createdAt, rumorId, groupId, expiresAt',
      messageMeta: 'id, conversationId, groupId, [conversationId+time+id], [conversationId+own+time+id], [conversationId+failed+id]',
      conversationMeta: 'conversationId',
      historyState: 'key',
    })
    // v7: bozze locali cifrate at-rest (tabella locale esclusa dal backup canonico).
    this.version(7).stores({
      drafts: 'key',
    })
    // v8: reazioni NIP-25 contestualizzate (FL-23), emoji cifrato at-rest e
    // incluso come tabella opzionale nel backup canonico v2.
    this.version(8).stores({
      reactions: '[rumorId+context+senderPubkey], context, rumorId',
    })
  }
}

// --- Partizionamento del DB per identità ---
// Un IndexedDB per pubkey (nostr-chat-v1-<pubkey>) invece di uno condiviso: elimina
// alla radice la comingling cross-identità (crash da decrypt, gruppi di un'identità
// visibili in un'altra, grafo sociale in chiaro condiviso). Il partizionamento è
// puro storage locale: nessun impatto sul protocollo Nostr (i gift wrap restano
// per-pubkey e si ri-sincronizzano dai relay).
const LEGACY_DB_NAME = 'nostr-chat-v1'
const ANON_DB_NAME = 'nostr-chat-anon' // sessione non autenticata (nessun dato sensibile)
const DB_PREFIX = 'nostr-chat-v1-'
const MIGRATION_FLAG = 'flectos-db-partitioned-v1'

function dbNameForPubkey(pubkey: string | null): string {
  return pubkey ? DB_PREFIX + pubkey : ANON_DB_NAME
}

// Legge la pubkey persistita da zustand ('nostr-auth') così, già all'import, il DB
// punta all'identità giusta: al reload non c'è finestra in cui le query colpiscono
// un DB sbagliato prima che il lifecycle esplicito parta.
function persistedPubkey(): string | null {
  try {
    const raw = localStorage.getItem('nostr-auth')
    if (!raw) return null
    const pk = JSON.parse(raw)?.state?.publicKey
    return typeof pk === 'string' && /^[0-9a-f]{64}$/.test(pk) ? pk : null
  } catch {
    return null
  }
}

// Costruisce un'istanza DB registrando la migrazione legacy come handler 'ready':
// se il callback ritorna una Promise, Dexie mette in coda TUTTE le query finché la
// migrazione non è completata → gate di readiness senza toccare le singole funzioni.
const openingDatabases = new WeakMap<NostrDB, Promise<void>>()
const databaseLifecycles = new WeakMap<NostrDB, { cancelled: boolean }>()
const retirements = new Map<string, Promise<void>>()
const instancesByName = new Map<string, Set<NostrDB>>()
const deletionsInFlight = new Map<string, number>()
const deletionQueues = new Map<string, Promise<void>>()

function isDeleting(name: string): boolean {
  return (deletionsInFlight.get(name) ?? 0) > 0
}
function beginDeletion(name: string): void {
  deletionsInFlight.set(name, (deletionsInFlight.get(name) ?? 0) + 1)
}
function endDeletion(name: string): void {
  const left = (deletionsInFlight.get(name) ?? 1) - 1
  if (left > 0) deletionsInFlight.set(name, left)
  else deletionsInFlight.delete(name)
}

/** Serialize retirements by database name. A DB can leave the active slot
 * before its ready handler has finished, so account deletion cannot rely only
 * on the active object's promise. */
function trackRetirement(name: string, work: Promise<void>): Promise<void> {
  const previous = retirements.get(name) ?? Promise.resolve()
  const chained = previous.then(() => work, () => work)
  retirements.set(name, chained)
  void chained.finally(() => {
    if (retirements.get(name) === chained) retirements.delete(name)
  })
  return chained
}

// Closing Dexie while its ready callback is running can leave open() pending
// forever. Stop only between committed rebuild batches, then close after ready.
function retireDatabase(target: NostrDB): Promise<void> {
  const lifecycle = databaseLifecycles.get(target)
  if (lifecycle) lifecycle.cancelled = true
  const cleanup = () => {
    const set = instancesByName.get(target.name)
    if (!set) return
    set.delete(target)
    if (!set.size) instancesByName.delete(target.name)
  }
  const close = () => {
    try {
      return Promise.resolve(target.close() as unknown as Promise<void> | void)
        .catch(() => undefined)
        .then(cleanup, cleanup)
    } catch {
      cleanup()
      return Promise.resolve()
    }
  }
  const opening = openingDatabases.get(target)
  return trackRetirement(target.name, opening ? opening.then(close, close) : close())
}
function openDatabase(target: NostrDB): Promise<void> {
  const existing = openingDatabases.get(target)
  if (existing) return existing
  const opening = target.open().then(() => undefined)
  openingDatabases.set(target, opening)
  void opening.then(
    () => { if (openingDatabases.get(target) === opening) openingDatabases.delete(target) },
    () => { if (openingDatabases.get(target) === opening) openingDatabases.delete(target) },
  )
  return opening
}

function makeDb(name: string): NostrDB {
  const instance = new NostrDB(name)
  const lifecycle = { cancelled: false }
  databaseLifecycles.set(instance, lifecycle)
  const set = instancesByName.get(name) ?? new Set<NostrDB>()
  set.add(instance)
  instancesByName.set(name, set)
  if (name.startsWith(DB_PREFIX)) {
    instance.on('ready', async () => {
      await migrateLegacyIfNeeded(instance)
      await rebuildHistoryIndex(instance, () => !lifecycle.cancelled)
    })
  }
  return instance
}

// No full-history array at startup. The checkpoint commits with each batch;
// another tab/crash cannot leave a completed marker over a partial index.
async function rebuildHistoryIndex(target: NostrDB, isCurrent: () => boolean): Promise<void> {
  let complete=false
  while (!complete && isCurrent()) {
    await Dexie.vip(()=>target.transaction('rw',target.messages,target.messageMeta,target.conversationMeta,target.historyState,async()=> {
      const state=await target.historyState.get('index-v1')
      if (state?.complete) { complete=true; return }
      const rows=await (state?.cursor ? target.messages.where(':id').above(state.cursor) : target.messages.orderBy(':id')).limit(500).toArray()
      if (rows.length) await indexMessages(target,rows)
      complete=rows.length<500
      await target.historyState.put({key:'index-v1',complete,...(rows.length ? {cursor:rows[rows.length-1].id} : state?.cursor ? {cursor:state.cursor} : {})})
    }))
  }
}

// Migrazione one-time: il vecchio 'nostr-chat-v1' conteneva i dati di TUTTE le
// identità mescolati. Alla prima apertura di un DB per-identità copiamo il legacy
// nella prima identità e lo eliminiamo (flag globale, gira una volta sola). I record
// di altre identità restano illeggibili (chiave diversa) ma il guard
// _tryDecryptMessage li scarta; per i single-identity (caso comune) nessuna perdita.
async function migrateLegacyIfNeeded(target: NostrDB): Promise<void> {
  if (localStorage.getItem(MIGRATION_FLAG)) return
  try {
    if (!(await Dexie.exists(LEGACY_DB_NAME))) return
    const legacy = new NostrDB(LEGACY_DB_NAME)
    await legacy.open()
    const [msgs, groups, members, keys] = await Promise.all([
      legacy.messages.toArray(),
      legacy.groups.toArray(),
      legacy.groupMembers.toArray(),
      legacy.groupKeys.toArray(),
    ])
    await target.transaction('rw', target.messages, target.groups, target.groupMembers, target.groupKeys, async () => {
      if (msgs.length) await target.messages.bulkPut(msgs)
      if (groups.length) await target.groups.bulkPut(groups)
      if (members.length) await target.groupMembers.bulkPut(members)
      if (keys.length) await target.groupKeys.bulkPut(keys)
    })
    legacy.close()
    await Dexie.delete(LEGACY_DB_NAME)
  } catch (e) {
    console.warn('[db] migrazione legacy fallita (i dati si ricostruiranno dai relay):', e)
  } finally {
    localStorage.setItem(MIGRATION_FLAG, '1')
  }
}

let db = makeDb(dbNameForPubkey(persistedPubkey()))

type OverlayRows = {
  messages: Map<string, DecryptedMessage>
  groups: Map<string, GroupRecord>
  groupKeys: Map<string, GroupKeyRecord>
  pendingGroupInvites: Map<string, PendingGroupInviteRecord>
}
const overlays = new Map<string, OverlayRows>()
function overlay(name = db.name): OverlayRows {
  let rows = overlays.get(name)
  if (!rows) {
    rows = { messages: new Map(), groups: new Map(), groupKeys: new Map(), pendingGroupInvites: new Map() }
    overlays.set(name, rows)
  }
  return rows
}
function ownerOf(name = db.name): string { return name.startsWith(DB_PREFIX) ? name.slice(DB_PREFIX.length) : '' }
function mergeRows<T>(rows: T[], pending: Map<string, T>, key: (r: T) => string): T[] {
  const all = new Map(rows.map((r) => [key(r), r]))
  for (const [id, value] of pending) all.set(id, value)
  return [...all.values()]
}

/** Plaintext exists only in session memory until this identity can persist it. */
async function putWithOverlay<T>(
  table: keyof OverlayRows, id: string, value: T,
  encrypt: (value: T) => Promise<T>, tags: string[],
): Promise<void> {
  const owner = useAuthStore.getState().publicKey
  const name = dbNameForPubkey(owner || null)
  const pending = overlay(name)[table] as Map<string, T>
  const snapshot = structuredClone(value)
  cancelDeferredWrites(table + ':' + id, owner)
  pending.set(id, snapshot)
  if (table === 'messages') notifyHistoryChanged()
  const commit = async (isCurrent: () => boolean): Promise<void> => {
    if (pending.get(id) !== snapshot || !isCurrent()) return
    if (db.name !== name || useAuthStore.getState().publicKey !== owner || _atRestDefer()) {
      deferWrite(commit, { owner, tags: [table + ':' + id, ...tags] })
      return
    }
    const target = db
    await trackAtRestWrite(owner, async () => {
      const encrypted = await encrypt(snapshot)
      if (!isCurrent() || pending.get(id) !== snapshot) return
      if (table === 'messages') {
        await target.transaction('rw',target.messages,target.messageMeta,target.conversationMeta,async()=> {
          await target.messages.put(encrypted as DecryptedMessage)
          await indexMessages(target,[encrypted as DecryptedMessage])
        })
      } else await (target[table] as Table<T, unknown>).put(encrypted)
      if (pending.get(id) === snapshot) pending.delete(id)
      if (table === 'messages') { onDbChange?.(); notifyHistoryChanged() }
    })
  }
  if (db.name !== name || _atRestDefer()) deferWrite(commit, { owner, tags: [table + ':' + id, ...tags] })
  else await commit(() => pending.get(id) === snapshot)
}

// Attiva il DB dell'identità `pubkey` (login/switch). Idempotente.
let dbOpenGeneration = 0
export async function openDbForIdentity(
  pubkey: string, activate?: () => void, isCurrent: () => boolean = () => true,
): Promise<void> {
  const name = dbNameForPubkey(pubkey)
  if (isDeleting(name)) throw new Error('DB_OPEN_CANCELLED')
  const generation = ++dbOpenGeneration
  const next = db.name === name ? db : makeDb(name)
  try {
    await openDatabase(next)
  } catch (error) {
    if (next !== db) void retireDatabase(next)
    throw error
  }
  if (isDeleting(name) || databaseLifecycles.get(next)?.cancelled || generation !== dbOpenGeneration || !isCurrent()) {
    if (next !== db) void retireDatabase(next)
    throw new Error('DB_OPEN_CANCELLED')
  }
  const previous = db
  db = next
  try { activate?.() } catch (error) { db = previous; if (next !== previous) void retireDatabase(next); throw error }
  if (previous !== next) void retireDatabase(previous)
}

/** Start the anonymous-DB switch and return both the retirement of the old
 * connection and the readiness of the new one. Callers that only need the
 * switch (logout) can ignore the retirement; account deletion must await it
 * before deleting the IndexedDB database. */
function beginAnonymousSwitch(): { retiring: Promise<void>; ready: Promise<void> } {
  dbOpenGeneration++
  overlays.clear()
  invalidateAllDrafts()
  const previous = db
  const retiring = retireDatabase(previous)
  db = makeDb(ANON_DB_NAME)
  return { retiring, ready: openDatabase(db) }
}

// Chiude il DB attivo (logout/blocco) SENZA cancellare dati: passa a un DB anonimo
// vuoto così eventuali query residue non toccano i dati dell'identità uscita. I dati
// dell'identità restano nel suo DB per il prossimo accesso.
export async function closeDb(): Promise<void> {
  const { ready } = beginAnonymousSwitch()
  await ready
}

async function deleteIdentityDbNow(name: string, pubkey: string): Promise<void> {
  const known = instancesByName.get(name)
  let retiring: Promise<void> = retirements.get(name) ?? Promise.resolve()
  if (db.name === name) {
    // The active connection is switched separately; any older inactive
    // instances of the same name still need their own retirement.
    for (const target of known ?? []) if (target !== db) void retireDatabase(target)
    const switched = beginAnonymousSwitch()
    retiring = switched.retiring
    await switched.ready
  } else if (known?.size) {
    // An open/rebuild that is not active yet is exactly the case where the
    // old code called Dexie.delete against a still-opening connection.
    for (const target of known) void retireDatabase(target)
    retiring = retirements.get(name) ?? retiring
  }
  dropDeferredWrites(pubkey)
  overlays.delete(name)
  await retiring
  await Dexie.delete(name)
}

// Elimina completamente il DB di una specifica identità (rimuovi account).
export async function deleteIdentityDb(pubkey: string): Promise<void> {
  const name = dbNameForPubkey(pubkey)
  beginDeletion(name)
  // Serialize deletions per name and keep the gate closed until the LAST
  // concurrent deletion finishes. Releasing it after the first one would let a
  // concurrent open succeed while the second Dexie.delete is still pending.
  const previous = deletionQueues.get(name) ?? Promise.resolve()
  const task = previous.then(
    () => deleteIdentityDbNow(name, pubkey),
    () => deleteIdentityDbNow(name, pubkey),
  )
  const tracked = task.catch(() => undefined)
  deletionQueues.set(name, tracked)
  try {
    await task
  } finally {
    endDeletion(name)
    if (!isDeleting(name) && deletionQueues.get(name) === tracked) deletionQueues.delete(name)
  }
}

// --- helpers base64 senza spread (evita stack overflow su array grandi) ---

function _u8ToB64(buf: Uint8Array): string {
  let s = ''
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i])
  return btoa(s)
}

function _b64ToU8(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

// --- cifratura / decifratura di singoli campi stringa ---

async function _encryptField(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoded = new TextEncoder().encode(plaintext)
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)
  const packed = new Uint8Array(12 + ciphertext.byteLength)
  packed.set(iv, 0)
  packed.set(new Uint8Array(ciphertext), 12)
  return ENC_PREFIX + _u8ToB64(packed)
}

async function _decryptField(stored: string, key: CryptoKey): Promise<string> {
  // Backward compat: i messaggi già salvati in chiaro vengono restituiti invariati.
  if (!stored.startsWith(ENC_PREFIX)) return stored
  const packed = _b64ToU8(stored.slice(ENC_PREFIX.length))
  const iv = packed.slice(0, 12)
  const ciphertext = packed.slice(12)
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
  return new TextDecoder().decode(plaintext)
}

// --- cifratura / decifratura dell'intero record ---
// Vengono cifrati i campi che contengono testo del messaggio: content, mediaUrl,
// replyToContent. Gli indici strutturali (id, conversationId, senderPubkey,
// createdAt, isOwn, rumorId, replyToId, replyToIsOwn) restano in chiaro perché
// Dexie li usa per le query; non contengono testo privato.

async function _encryptMessage(msg: DecryptedMessage, key: CryptoKey): Promise<DecryptedMessage> {
  const out: DecryptedMessage = { ...msg }
  out.content = await _encryptField(msg.content, key)
  if (msg.mediaUrl != null) out.mediaUrl = await _encryptField(msg.mediaUrl, key)
  if (msg.replyToContent != null) out.replyToContent = await _encryptField(msg.replyToContent, key)
  // Media E2EE: chiave, nonce e nome originale del file sono segreti quanto il contenuto.
  if (msg.mediaKey != null) out.mediaKey = await _encryptField(msg.mediaKey, key)
  if (msg.mediaNonce != null) out.mediaNonce = await _encryptField(msg.mediaNonce, key)
  if (msg.mediaName != null) out.mediaName = await _encryptField(msg.mediaName, key)
  return out
}

async function _decryptMessage(msg: DecryptedMessage, key: CryptoKey): Promise<DecryptedMessage> {
  const out: DecryptedMessage = { ...msg }
  out.content = await _decryptField(msg.content, key)
  if (msg.mediaUrl != null) out.mediaUrl = await _decryptField(msg.mediaUrl, key)
  if (msg.replyToContent != null) out.replyToContent = await _decryptField(msg.replyToContent, key)
  if (msg.mediaKey != null) out.mediaKey = await _decryptField(msg.mediaKey, key)
  if (msg.mediaNonce != null) out.mediaNonce = await _decryptField(msg.mediaNonce, key)
  if (msg.mediaName != null) out.mediaName = await _decryptField(msg.mediaName, key)
  return out
}

// Come _decryptMessage ma tollerante ai fallimenti: restituisce null se il record
// non è decifrabile con la chiave corrente. Succede perché l'IndexedDB è condiviso
// tra tutte le identità dello stesso device: una riga scritta da un'altra identità
// è cifrata con una DB key diversa e crypto.subtle.decrypt lancia OperationError.
// Senza questa guardia il rigetto si propaga nella Promise.all delle letture in
// blocco e fa crashare ricerca, lista conversazioni e apertura gruppi. Scartare la
// riga è corretto: non appartiene all'identità corrente e non è comunque leggibile.
async function _tryDecryptMessage(msg: DecryptedMessage, key: CryptoKey): Promise<DecryptedMessage | null> {
  try {
    return await _decryptMessage(msg, key)
  } catch {
    return null
  }
}

// Con NIP-07 _dbKey è null (privkey mai accessibile a JS): i messaggi vengono
// salvati e letti in chiaro, comportamento identico alla versione precedente.
async function _maybeEncrypt(msg: DecryptedMessage): Promise<DecryptedMessage> {
  const key = getDbKey()
  return key ? _encryptMessage(msg, key) : msg
}

async function _maybeDecrypt(msg: DecryptedMessage): Promise<DecryptedMessage | undefined> {
  const key = getDbKey()
  // Chiave assente ma record cifrato: NON restituirlo in chiaro (mostrerebbe "enc:…"
  // spazzatura). Succede nella finestra di degrado del signer at-rest (#12): il record
  // ricompare appena la chiave viene sbloccata.
  if (!key) return msg.content.startsWith(ENC_PREFIX) ? undefined : msg
  return (await _tryDecryptMessage(msg, key)) ?? undefined
}

async function _maybeDecryptAll(msgs: DecryptedMessage[]): Promise<DecryptedMessage[]> {
  const key = getDbKey()
  if (!key) return msgs.filter(m => !m.content.startsWith(ENC_PREFIX))
  const decrypted = await Promise.all(msgs.map(m => _tryDecryptMessage(m, key)))
  return decrypted.filter((m): m is DecryptedMessage => m !== null)
}

// --- API pubblica ---

// Listener disaccoppiato per segnalare modifiche al DB (auto-backup, Fase 2).
// Registry qui per evitare il ciclo database.ts <-> store/auth; lo registra
// useAutoBackup con notifyDbChanged. Nullable: se non registrato, no-op.
let onDbChange: (() => void) | null = null
const historyListeners=new Set<()=>void>()
const callsListeners=new Set<()=>void>()
const previewListeners=new Set<(conversationId:string,deletedId:string)=>void>()
export function subscribeDeletedPreview(listener:(conversationId:string,deletedId:string)=>void):()=>void {
  previewListeners.add(listener);return ()=>{previewListeners.delete(listener)}
}
function notifyHistoryChanged(): void { for (const listener of historyListeners) listener() }
export function subscribeMessageHistory(listener: ()=>void): ()=>void {
  historyListeners.add(listener); return ()=>{historyListeners.delete(listener)}
}
function notifyCallsChanged(): void { for (const listener of callsListeners) listener() }
export function subscribeCallsChanged(listener: ()=>void): ()=>void {
  callsListeners.add(listener); return ()=>{callsListeners.delete(listener)}
}
export function setDbChangeListener(fn: (() => void) | null): void {
  onDbChange = fn
}

/**
 * FL-06: la scrittura va rinviata?
 *
 * Sì quando manca la DB key E l'utente non ha acconsentito al chiaro. In quello
 * stato il codice precedente scriveva in chiaro, in silenzio, mentre
 * l'impostazione diceva "cifratura attiva".
 */
function _atRestDefer(): boolean {
  if (atRestWritesPaused(ownerOf())) return true
  const st = useAtRestStore.getState()
  return (
    atRestWriteMode({
      hasKey: getDbKey() != null,
      atRestRequested: st.richiesta,
      plaintextOptIn: st.plaintextOptIn,
    }) === 'defer'
  )
}

export async function saveMessage(msg: DecryptedMessage): Promise<void> {
  await putWithOverlay('messages', msg.id, msg, _maybeEncrypt, ['messages', 'conversation:' + msg.conversationId, ...(msg.groupId ? ['group:' + msg.groupId] : [])])
}

// Messaggi con allegato media (DM + gruppi), per popolare la cartella /allegati
// del Drive. `mediaType` è in chiaro (non cifrato at-rest) → filtriamo prima e
// decifriamo solo i record rilevanti. I media di gruppo E2EE hanno chiave/nonce
// come i DM; i messaggi di gruppo storici possono essere in chiaro (nessuna chiave).
export async function getMediaMessages(): Promise<DecryptedMessage[]> {
  const rows = await db.messages
    .filter((m) => m.mediaType != null && m.mediaUrl != null)
    .toArray()
  return mergeRows(await _maybeDecryptAll(rows), new Map([...overlay().messages].filter(([, m]) => m.mediaType != null && m.mediaUrl != null)), (m) => m.id)
}

export async function searchMessages(query: string, options: { signal?: AbortSignal; limit?: number; conversationId?: string } = {}): Promise<DecryptedMessage[]> {
  const q = query.toLowerCase().trim()
  if (!q) return []
  // Page by primary key: historical missing/invalid timestamps must remain
  // searchable. Only decrypt one page and retain the newest requested matches.
  const target = db, owner = useAuthStore.getState().publicKey
  const key = getDbKey()
  const pending = new Map(overlay(target.name).messages)
  const limit = options.limit === undefined ? Infinity : Math.max(0, Math.trunc(options.limit))
  const assertCurrent = () => {
    if (options.signal?.aborted) throw new DOMException('Search cancelled', 'AbortError')
    if (target !== db || owner !== useAuthStore.getState().publicKey || key !== getDbKey()) {
      throw new DOMException('Search identity changed', 'AbortError')
    }
  }
  assertCurrent()
  if (!limit) return []
  const results: DecryptedMessage[] = []
  const BATCH = 200
  const compare = (a: DecryptedMessage, b: DecryptedMessage) =>
    ((Number.isFinite(b.createdAt) ? b.createdAt : 0) - (Number.isFinite(a.createdAt) ? a.createdAt : 0)) || a.id.localeCompare(b.id)
  const inspect = async (batch: DecryptedMessage[]) => {
    assertCurrent()
    const scoped = options.conversationId
      ? batch.filter(m => m.conversationId === options.conversationId)
      : batch
    if (scoped.length === 0) return
    // Senza chiave i messaggi cifrati at-rest sono base64: cercarci dentro
    // dava corrispondenze casuali e mostrava ciphertext come risultato (W-SEC-11).
    const decrypted: DecryptedMessage[] = key
      ? (await Promise.all(scoped.map(m => _tryDecryptMessage(m, key))))
          .filter((m): m is DecryptedMessage => m !== null)
      : scoped.filter(m => !m.content.startsWith(ENC_PREFIX))
    assertCurrent()
    for (const m of decrypted) {
      const fileName = m.mediaName && !m.mediaName.startsWith(ENC_PREFIX) ? m.mediaName : ''
      if (m.content.toLowerCase().includes(q) || (fileName && fileName.toLowerCase().includes(q))) {
        results.push(m)
      }
    }
    results.sort(compare)
    if (results.length > limit) results.length = limit
  }
  let cursor: string | undefined
  while (true) {
    assertCurrent()
    const rows = await (cursor === undefined
      ? target.messages.orderBy(':id').limit(BATCH)
      : target.messages.where(':id').above(cursor).limit(BATCH)).toArray()
    assertCurrent()
    const batch = rows.map(row => {
      const current = pending.get(row.id) ?? row
      pending.delete(row.id)
      return current
    })
    await inspect(batch)
    if (rows.length < BATCH) break
    cursor = rows[rows.length - 1].id
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }
  let batch: DecryptedMessage[] = []
  for (const row of pending.values()) {
    batch.push(row)
    if (batch.length === BATCH) {
      await inspect(batch); batch = []
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
  }
  await inspect(batch)
  return results
}

export async function existsById(id: string): Promise<boolean> {
  return overlay().messages.has(id) || (await db.messages.get(id)) !== undefined
}

export async function getMessageById(id: string): Promise<DecryptedMessage | undefined> {
  if (overlay().messages.has(id)) return structuredClone(overlay().messages.get(id))
  const row = await db.messages.get(id)
  if (!row) return undefined
  return _maybeDecrypt(row)
}

export async function getMessageByRumorId(
  rumorId: string,
  conversationId?: string,
): Promise<DecryptedMessage | undefined> {
  const pending = [...overlay().messages.values()].find(
    (m) => m.rumorId === rumorId && (conversationId === undefined || m.conversationId === conversationId),
  )
  if (pending) return structuredClone(pending)
  const query = db.messages.where('rumorId').equals(rumorId)
  const row = conversationId === undefined
    ? await query.first()
    : await query.filter((m) => m.conversationId === conversationId).first()
  if (!row) return undefined
  return _maybeDecrypt(row)
}

// Trova le risposte che citano rumorId ma non hanno ancora replyToContent
// (caso: risposta arrivata prima del messaggio originale per via dei timestamp casuali NIP-59)
export async function getPendingRepliesForRumorId(
  rumorId: string,
  conversationId?: string,
): Promise<DecryptedMessage[]> {
  const matches = (msg: DecryptedMessage) =>
    msg.replyToId === rumorId &&
    msg.replyToContent == null &&
    (conversationId === undefined || msg.conversationId === conversationId)
  const rows = await db.messages.filter(matches).toArray()
  return mergeRows(
    await _maybeDecryptAll(rows),
    new Map([...overlay().messages].filter(([, m]) => matches(m))),
    (m) => m.id,
  )
}

export async function deleteMessageById(id: string): Promise<void> {
  cancelDeferredWrites('restore', ownerOf())
  cancelDeferredWrites('messages:' + id, ownerOf())
  const pendingConversation=overlay().messages.get(id)?.conversationId
  overlay().messages.delete(id)
  let conversationId=pendingConversation
  const target=db
  await target.transaction('rw',target.messages,target.messageMeta,target.conversationMeta,async()=> {
    const meta=await target.messageMeta.get(id)
    conversationId=meta?.conversationId ?? conversationId
    await target.messages.delete(id); await target.messageMeta.delete(id)
    if (meta) await refreshConversation(target,meta.conversationId)
  })
  if (conversationId) for (const listener of previewListeners) listener(conversationId,id)
  notifyHistoryChanged()
}

export async function deleteMessagesByConversation(contactPubkey: string): Promise<void> {
  cancelDeferredWrites('restore', ownerOf())
  cancelDeferredWrites('conversation:' + contactPubkey, ownerOf())
  nextDraftSeq(contactPubkey)
  for (const [id, msg] of overlay().messages) if (msg.conversationId === contactPubkey) overlay().messages.delete(id)
  await db.transaction('rw',db.messages,db.messageMeta,db.conversationMeta,db.drafts,async()=> {
    await db.messages.where('conversationId').equals(contactPubkey).delete()
    await db.messageMeta.where('conversationId').equals(contactPubkey).delete()
    await db.conversationMeta.delete(contactPubkey)
    await db.drafts.delete(contactPubkey)
  })
  notifyHistoryChanged()
}

export async function deleteAllMessages(): Promise<void> {
  cancelDeferredWrites('restore', ownerOf())
  cancelDeferredWrites('messages', ownerOf())
  overlay().messages.clear()
  await db.transaction('rw',db.messages,db.messageMeta,db.conversationMeta,async()=> {
    await db.messages.clear(); await db.messageMeta.clear(); await db.conversationMeta.clear()
  })
  notifyHistoryChanged()
}

// Downgrade at-rest → plaintext (#12 opt-out): decifra tutti i messaggi e le chiavi
// di gruppo con la DB key CORRENTE e li riscrive in chiaro. Va chiamata MENTRE la
// chiave è ancora disponibile; il chiamante poi azzera la key + il blob del signer.
// I record di altre identità (non decifrabili) vengono lasciati intatti.
export async function rewriteAllPlaintext(): Promise<void> {
  const target = db
  const key = getDbKey()
  if (!key) return
  const [rows, gks, invites, grps] = await Promise.all([target.messages.toArray(), target.groupKeys.toArray(), target.pendingGroupInvites.toArray(), target.groups.toArray()])
  const decMsgs = (await Promise.all(rows.map(r => _tryDecryptMessage(r, key))))
    .filter((m): m is DecryptedMessage => m !== null)
  const decGks = (await Promise.all(gks.map(k => _maybeDecryptGroupKey(k, key))))
    .filter((k): k is GroupKeyRecord => k !== undefined)
  const decInvites = (await Promise.all(invites.map(i => _maybeDecryptInvite(i, key))))
    .filter((i): i is PendingGroupInviteRecord => i !== undefined)
  const decGroups = (await Promise.all(grps.map(g => _maybeDecryptGroup(g, key))))
    .filter((g): g is GroupRecord => g !== undefined)
  if (target !== db || key !== getDbKey()) throw new Error('AT_REST_IDENTITY_CHANGED')
  invalidateAllDrafts()
  await target.transaction('rw', [target.messages, target.groupKeys, target.pendingGroupInvites, target.groups, target.drafts], async () => {
    if (decMsgs.length) await target.messages.bulkPut(decMsgs) // bulkPut scrive as-is = in chiaro
    if (decGks.length) await target.groupKeys.bulkPut(decGks)
    if (decInvites.length) await target.pendingGroupInvites.bulkPut(decInvites)
    if (decGroups.length) await target.groups.bulkPut(decGroups)
    await target.drafts.clear()
  })
}

/** Upgrade historical plaintext fields after unlock without rewriting newer rows.
 * WebCrypto runs outside Dexie transactions; the transaction only compares the
 * snapshot and writes its encrypted replacement. Deletions and concurrent writes
 * therefore win over a stale sweep, and existing ciphertext is never re-keyed.
 */
export async function sweepLegacyPlaintext(): Promise<number> {
  const target = db
  const owner = useAuthStore.getState().publicKey
  const key = getDbKey()
  const generation = dbOpenGeneration
  const current = () => target === db && generation === dbOpenGeneration &&
    owner === useAuthStore.getState().publicKey && ownerOf(target.name) === owner &&
    key === getDbKey() && useAtRestStore.getState().richiesta && !atRestWritesPaused(owner)
  if (!owner || !key || !current()) return 0
  return trackAtRestWrite(owner, async () => {
    type Row = Record<string, unknown>
    const plans: Array<{ table: Table<Row, unknown>; fields: string[]; id: (row: Row) => unknown }> = [
      { table: target.messages as unknown as Table<Row, unknown>, fields: ['content', 'mediaUrl', 'mediaName', 'replyToContent', 'mediaKey', 'mediaNonce'], id: row => row.id },
      { table: target.groups as unknown as Table<Row, unknown>, fields: ['name', 'picture'], id: row => row.groupId },
      { table: target.groupKeys as unknown as Table<Row, unknown>, fields: ['keyHex'], id: row => [row.groupId, row.keyVersion] },
      { table: target.pendingGroupInvites as unknown as Table<Row, unknown>, fields: ['keyHex'], id: row => [row.groupId, row.senderPubkey] },
    ]
    let updated = 0
    for (const plan of plans) {
      if (!current()) return updated
      const rows = await plan.table.toArray()
      for (const row of rows) {
        if (!current()) return updated
        const fields = plan.fields.filter(field => typeof row[field] === 'string' && !(row[field] as string).startsWith(ENC_PREFIX))
        if (!fields.length) continue
        const snapshot = JSON.stringify(row)
        const encrypted = { ...row }
        for (const field of fields) encrypted[field] = await _encryptField(row[field] as string, key)
        if (!current()) return updated
        await target.transaction('rw', plan.table, async () => {
          const latest = await plan.table.get(plan.id(row))
          if (!current() || !latest || JSON.stringify(latest) !== snapshot) return
          await plan.table.put(encrypted)
          updated++
        })
      }
    }
    return updated
  })
}

// Both local login activation and remote-key unlock announce readiness here.
// Failed encryption leaves the original row intact and can be retried on unlock.
registerRehydrate(() => {
  void sweepLegacyPlaintext().catch(error => console.warn('[atRest] legacy encryption sweep failed:', error))
})

// Versione dello schema Dexie corrente (l'ultima this.version() sopra). Salvata
// nello snapshot di backup per la compat al restore su un altro device.
// Il bump a 6 aggiunge indici/riepiloghi locali e il bump a 7 la tabella locale
// `drafts` (bozze cifrate at-rest), tutti esclusi dal backup. Innocuo: il restore
// discrimina su formatVersion (2), non su dbVersion, e la tabella `calls` resta
// fuori dal dump canonico.
export const DB_SCHEMA_VERSION = 8

export interface DbTablesDump {
  messages: unknown[]
  groups: unknown[]
  groupMembers: unknown[]
  groupKeys: unknown[]
}

// Dump grezzo delle 4 tabelle per il backup (Fase 2). Le righe sono AS-IS (i
// messaggi/chiavi restano cifrati at-rest): lo snapshot viene poi ri-cifrato con
// la DB-key, quindi il doppio strato è innocuo e il restore le riscrive identiche.
export async function dumpAllTables(): Promise<DbTablesDump> {
  return db.transaction('r', db.messages, db.groups, db.groupMembers, db.groupKeys, async () => ({
    messages: await db.messages.toArray(),
    groups: await db.groups.toArray(),
    groupMembers: await db.groupMembers.toArray(),
    groupKeys: await db.groupKeys.toArray(),
  }))
}

// Ripristina le tabelle da uno snapshot decifrato. bulkPut = UPSERT per chiave
// primaria: merge NON distruttivo (non cancella i dati locali più recenti, aggiunge
// la history mancante). Da chiamare sul DB dell'identità corretta (già aperto).
export async function restoreTables(t: DbTablesDump): Promise<void> {
  await db.transaction('rw', [db.messages, db.messageMeta, db.conversationMeta, db.groups, db.groupMembers, db.groupKeys], async () => {
    if (t.messages.length) {
      await db.messages.bulkPut(t.messages as DecryptedMessage[])
      await indexMessages(db,t.messages as DecryptedMessage[])
    }
    if (t.groups.length) await db.groups.bulkPut(t.groups as never[])
    if (t.groupMembers.length) await db.groupMembers.bulkPut(t.groupMembers as never[])
    if (t.groupKeys.length) await db.groupKeys.bulkPut(t.groupKeys as never[])
  })
  notifyHistoryChanged()
}

// --- Formato canonico del backup (v2, interop web↔Android) ---
// Il formato canonico (lib/backup/canonical.ts) vuole righe PLAINTEXT con nomi
// campo camelCase condivisi. Il DB web invece conserva i campi sensibili cifrati
// at-rest ("enc:..."): il dump quindi DECIFRA prima di esportare e il restore
// RI-CIFRA con la chiave at-rest corrente prima di scrivere. Chiavi di gruppo e
// nome/immagine gruppo inclusi (stessi helper delle letture normali).

/** Le 4 tabelle conversazionali + storico chiamate opzionale nel formato canonico (dump). */
export interface CanonicalDbDump {
  messages: CanonicalMessage[]
  groups: CanonicalGroup[]
  group_members: CanonicalGroupMember[]
  group_keys: CanonicalGroupKey[]
  calls?: CanonicalCallRecord[]
  reactions?: CanonicalReaction[]
}

function _msgToCanonical(m: DecryptedMessage): CanonicalMessage {
  const out: CanonicalMessage = {
    id: m.id,
    conversationId: m.conversationId,
    senderPubkey: m.senderPubkey,
    content: m.content,
    createdAt: m.createdAt,
    isOwn: m.isOwn,
  }
  if (m.mediaUrl != null) out.mediaUrl = m.mediaUrl
  if (m.mediaType != null) out.mediaType = m.mediaType
  if (m.mediaKey != null) out.mediaKey = m.mediaKey
  if (m.mediaNonce != null) out.mediaNonce = m.mediaNonce
  if (m.mediaHash != null) out.mediaHash = m.mediaHash
  if (m.mediaMime != null) out.mediaMime = m.mediaMime
  if (m.mediaName != null) out.mediaName = m.mediaName
  if (m.mediaSize != null) out.mediaSize = m.mediaSize
  if (m.rumorId != null) out.rumorId = m.rumorId
  if (m.replyToId != null) out.replyToId = m.replyToId
  if (m.replyToContent != null) out.replyToContent = m.replyToContent
  if (m.replyToIsOwn != null) out.replyToIsOwn = m.replyToIsOwn
  if (m.groupId != null) out.groupId = m.groupId
  if (m.expiresAt != null) out.expiresAt = m.expiresAt
  // sendState volutamente escluso: stato di outbox locale, non canonico.
  return out
}

function _groupToCanonical(g: GroupRecord): CanonicalGroup {
  const out: CanonicalGroup = {
    groupId: g.groupId,
    name: g.name,
    groupType: g.groupType,
    access: g.access,
    myRole: g.myRole,
    createdAt: g.createdAt,
    lastMessageAt: g.lastMessageAt,
    unreadCount: g.unreadCount,
  }
  if (g.picture != null) out.picture = g.picture
  if (g.keyVersion != null) out.keyVersion = g.keyVersion
  if (g.removed != null) out.removed = g.removed
  if (g.membersProvisional != null) out.membersProvisional = g.membersProvisional
  // FL-03: il flag "gruppo non verificato" deve sopravvivere al reload e al backup.
  // Se andasse perso, un ripristino lo trasformerebbe in un gruppo CONFERMATO e
  // restituirebbe autorità a un admin che l'utente non ha mai accettato.
  if (g.unconfirmed != null) out.unconfirmed = g.unconfirmed
  if (g.pendingRoster != null) out.pendingRoster = normalizePendingRoster(g.pendingRoster)
  return out
}

/**
 * Dump delle 4 tabelle conversazionali in righe CANONICHE plaintext: i campi
 * at-rest ("enc:...") vengono decifrati con la DB-key corrente. Le righe non
 * decifrabili (identità diversa nel DB legacy migrato) vengono scartate, come
 * nelle letture normali.
 */
export async function dumpCanonicalTables(): Promise<CanonicalDbDump> {
  const [msgRows, grpRows, memRows, keyRows, callRows] = await db.transaction(
    'r', db.messages, db.groups, db.groupMembers, db.groupKeys, db.calls,
    async () => Promise.all([
      db.messages.toArray(),
      db.groups.toArray(),
      db.groupMembers.toArray(),
      db.groupKeys.toArray(),
      db.calls.toArray(),
    ]),
  )
  const messages = (await _maybeDecryptAll(msgRows)).map(_msgToCanonical)
  const groups: CanonicalGroup[] = []
  for (const r of grpRows) {
    const dec = await _maybeDecryptGroup(r)
    if (dec) groups.push(_groupToCanonical(dec))
  }
  const group_keys: CanonicalGroupKey[] = []
  for (const r of keyRows) {
    const dec = await _maybeDecryptGroupKey(r)
    if (dec) group_keys.push({ groupId: dec.groupId, keyVersion: dec.keyVersion, keyHex: dec.keyHex })
  }
  return {
    messages,
    groups,
    group_members: memRows.map(m => ({ groupId: m.groupId, pubkey: m.pubkey, role: m.role, addedAt: m.addedAt })),
    group_keys,
    calls: callRows.map(c => ({
      callId: c.callId,
      conversationId: c.conversationId,
      peerPubkey: c.peerPubkey,
      direction: c.direction,
      outcome: c.outcome,
      media: c.media,
      startedAt: c.startedAt,
      durationSec: c.durationSec,
      relayUsed: c.relayUsed,
      ...(typeof c.addressExposed === 'boolean' ? { addressExposed: c.addressExposed } : {}),
    })),
    reactions: await getAllReactions(),
  }
}

function _validCanonicalMessage(r: unknown): r is CanonicalMessage {
  const m = r as CanonicalMessage
  return !!m && typeof m.id === 'string' && typeof m.conversationId === 'string' &&
    typeof m.senderPubkey === 'string' && typeof m.content === 'string' &&
    typeof m.createdAt === 'number' && typeof m.isOwn === 'boolean'
}

function _validCanonicalGroup(r: unknown): r is CanonicalGroup {
  const g = r as CanonicalGroup
  return !!g && typeof g.groupId === 'string' && typeof g.name === 'string' &&
    typeof g.groupType === 'string' && typeof g.access === 'string' &&
    typeof g.myRole === 'string' && typeof g.createdAt === 'number' &&
    typeof g.lastMessageAt === 'number' && typeof g.unreadCount === 'number' &&
    (g.pendingRoster == null || (typeof g.pendingRoster.senderPubkey === 'string' &&
      Number.isSafeInteger(g.pendingRoster.createdAt) && Array.isArray(g.pendingRoster.members) &&
      (g.pendingRoster.removed == null || typeof g.pendingRoster.removed === 'boolean') &&
      g.pendingRoster.members.every(m => m && typeof m.pubkey === 'string' && ['admin', 'member'].includes(m.role))))
}

function _validCanonicalMember(r: unknown): r is CanonicalGroupMember {
  const m = r as CanonicalGroupMember
  return !!m && typeof m.groupId === 'string' && typeof m.pubkey === 'string' &&
    typeof m.role === 'string' && typeof m.addedAt === 'number'
}

function _validCanonicalKey(r: unknown): r is CanonicalGroupKey {
  const k = r as CanonicalGroupKey
  return !!k && typeof k.groupId === 'string' && typeof k.keyVersion === 'number' && typeof k.keyHex === 'string'
}

/**
 * Ripristina righe CANONICHE (plaintext) nelle 4 tabelle Dexie. Semantica
 * MERGE identica ad Android (INSERT OR IGNORE su messaggi/gruppi/membri/chiavi):
 * una riga con PK già presente localmente NON viene sovrascritta, il locale
 * vince, mai un downgrade (es. una chiave di gruppo vecchia non sostituisce la
 * nuova). I campi sensibili vengono RI-CIFRATI at-rest con la chiave corrente
 * prima della scrittura. Righe malformate: scartate, il restore prosegue.
 */
export async function restoreCanonicalTables(t: CanonicalDbDump): Promise<void> {
  const name = db.name
  const run = async (isCurrent: () => boolean): Promise<void> => {
    if (!isCurrent()) return
    if (db.name !== name || _atRestDefer()) {
      deferWrite(run, { owner: ownerOf(name), tags: ['restore'] })
      return
    }
    await restoreCanonicalTablesNow(t, isCurrent)
  }
  if (_atRestDefer()) deferWrite(run, { owner: ownerOf(name), tags: ['restore'] })
  else await run(() => db.name === name)
}

async function restoreCanonicalTablesNow(t: CanonicalDbDump, isCurrent: () => boolean): Promise<void> {
  const target = db
  const key = getDbKey()
  const assertCurrent = () => {
    if (!isCurrent() || db !== target || getDbKey() !== key) throw new Error('AT_REST_IDENTITY_CHANGED')
  }
  let callsChanged = false
  await trackAtRestWrite(ownerOf(target.name), () => target.transaction('rw', [target.messages, target.messageMeta, target.conversationMeta, target.groups, target.groupMembers, target.groupKeys, target.calls, target.reactions], async () => {
    assertCurrent()
    const msgs = t.messages.filter(_validCanonicalMessage)
    if (msgs.length) {
      const existing = new Set<string>(await target.messages.toCollection().primaryKeys())
      const fresh = msgs.filter(m => !existing.has(m.id))
      if (fresh.length) {
        const enc = await Promise.all(fresh.map(m => _maybeEncrypt(m as DecryptedMessage)))
        assertCurrent()
        await target.messages.bulkPut(enc)
        await indexMessages(target,enc)
      }
    }

    const grps = t.groups.filter(_validCanonicalGroup)
    if (grps.length) {
      const existing = new Set<string>(await target.groups.toCollection().primaryKeys())
      const fresh = grps.filter(g => !existing.has(g.groupId))
      if (fresh.length) {
        const enc = await Promise.all(fresh.map(g => _maybeEncryptGroup(g as GroupRecord)))
        assertCurrent()
        await target.groups.bulkPut(enc)
      }
    }

    assertCurrent()
    const mems = t.group_members.filter(_validCanonicalMember)
    if (mems.length) {
      const existing = new Set((await target.groupMembers.toCollection().primaryKeys()).map(([g, p]) => `${g}\u0000${p}`))
      const fresh = mems.filter(m => !existing.has(`${m.groupId}\u0000${m.pubkey}`))
      if (fresh.length) await target.groupMembers.bulkPut(fresh as GroupMemberRecord[])
    }

    assertCurrent()
    const keys = t.group_keys.filter(_validCanonicalKey)
    if (keys.length) {
      const existing = new Set((await target.groupKeys.toCollection().primaryKeys()).map(([g, v]) => `${g}\u0000${v}`))
      const fresh = keys.filter(k => !existing.has(`${k.groupId}\u0000${k.keyVersion}`))
      if (fresh.length) {
        const enc = await Promise.all(fresh.map(k => _maybeEncryptGroupKey(k as GroupKeyRecord)))
        assertCurrent()
        await target.groupKeys.bulkPut(enc)
      }
    }

    // Il web rappresenta la versione corrente della chiave di gruppo anche sul
    // record del gruppo (keyVersion); Android no (deriva da group_keys). Un
    // backup senza keyVersion non deve regredire la rotazione: la ricalcoliamo
    // dalla tabella group_keys (già unita sopra) per i gruppi che non l'hanno.
    assertCurrent()
    const allKeys = await target.groupKeys.toArray()
    const maxVersion = new Map<string, number>()
    for (const k of allKeys) {
      const cur = maxVersion.get(k.groupId) ?? 0
      if (k.keyVersion > cur) maxVersion.set(k.groupId, k.keyVersion)
    }
    await target.groups.filter(g => g.keyVersion == null).modify(g => {
      const v = maxVersion.get(g.groupId)
      if (v != null) g.keyVersion = v
    })

    if (t.calls?.length) {
      assertCurrent()
      const validCalls = t.calls.map(sanitizeCallRecord).filter((c): c is CallRecord => c !== null)
      for (const remote of validCalls) {
        const local = await target.calls.get(remote.callId)
        if (!local) {
          await target.calls.put(remote)
          callsChanged = true
        } else {
          const merged = mergeCallRecord(local, remote)
          if (!callRecordsEqual(local, merged)) {
            await target.calls.put(merged)
            callsChanged = true
          }
        }
      }
    }

    if (t.reactions?.length) {
      assertCurrent()
      for (const row of t.reactions) {
        if (!_validCanonicalReaction(row)) continue
        const sender = row.senderPubkey.toLowerCase()
        const rumorId = row.rumorId.trim()
        const context = row.context.trim()
        const existing = await target.reactions.get([rumorId, context, sender])
        if (existing && row.ts < existing.ts) continue
        const encEmoji = key ? await _encryptField(row.emoji, key) : row.emoji
        assertCurrent()
        await target.reactions.put({
          rumorId,
          context,
          senderPubkey: sender,
          emoji: encEmoji,
          ts: row.ts,
        })
      }
    }
  }))
  notifyHistoryChanged()
  if (callsChanged) notifyCallsChanged()
}

// Cancella TUTTI i dati locali dell'identità (messaggi + gruppi + membri + chiavi
// + storico chiamate) in un'unica transazione. Usato al logout: l'IndexedDB è
// condiviso tra le identità del device, e finora si svuotavano solo i messaggi - 
// le tabelle di gruppo restavano e comparivano nella sidebar della nuova identità.
// I dati si ricostruiscono dai relay al re-login (gift wrap kind:1059), come già
// per i messaggi. `calls` fa eccezione: è solo locale e non si ricostruisce da
// nessuna parte, ma proprio per questo NON deve sopravvivere al logout, sarebbe
// l'elenco di con chi ha parlato l'identità precedente, visibile alla successiva.
export async function deleteAllData(): Promise<void> {
  dropDeferredWrites(ownerOf())
  overlays.delete(db.name)
  invalidateAllDrafts()
  await db.transaction('rw', [db.messages, db.messageMeta, db.conversationMeta, db.groups, db.groupMembers, db.groupKeys, db.pendingGroupInvites, db.calls, db.drafts, db.reactions], async () => {
    await db.messages.clear()
    await db.messageMeta.clear(); await db.conversationMeta.clear()
    await db.groups.clear()
    await db.groupMembers.clear()
    await db.groupKeys.clear()
    await db.pendingGroupInvites.clear()
    await db.calls.clear()
    await db.drafts.clear()
    await db.reactions.clear()
  })
  notifyHistoryChanged()
  notifyCallsChanged()
}

export interface ConversationSummary {
  lastMessage: DecryptedMessage
  unreadCount: number
  hasOwnMessage: boolean
}

// Riepiloghi della sidebar: il badge conta i ricevuti dopo l'ultimo inviato.
// Solo l'anteprima richiede decifratura; le righe legacy di altre identità
// che non possono essere decifrate vengono scartate.
export async function getConversationSummaries(): Promise<ConversationSummary[]> {
  const target=db, generation=dbOpenGeneration
  await purgeExpiredMessageHistory(ownerOf(target.name))
  if(target!==db || generation!==dbOpenGeneration) return []
  const pending=new Map<string,DecryptedMessage[]>()
  for (const m of overlay(target.name).messages.values()) {
    const rows=pending.get(m.conversationId) ?? []; rows.push(m); pending.set(m.conversationId,rows)
  }
  const stored=await target.conversationMeta.toArray()
  const byId=new Map(stored.map(r=>[r.conversationId,r]))
  for (const [id,rows] of pending) {
    const meta=await target.transaction('r',target.messageMeta,async()=>deriveConversation(target,id,rows))
    if (meta) byId.set(id,meta)
  }
  const summaries: ConversationSummary[]=[]
  for (const meta of byId.values()) {
    const row=overlay(target.name).messages.get(meta.lastId) ?? await target.messages.get(meta.lastId)
    if (!row) continue
    const [lastMessage]=await _maybeDecryptAll([row])
    if (lastMessage) summaries.push({lastMessage,unreadCount:meta.unreadCount,hasOwnMessage:Boolean(meta.lastOwnId)})
  }
  if (target!==db || generation!==dbOpenGeneration) return []
  return summaries
}

// Expiry is independent of the currently displayed page. The index yields at
// most 200 candidate IDs per transaction; old history is never materialized.
const expiryJobs=new WeakMap<NostrDB,Promise<number>>()
export function purgeExpiredMessageHistory(expectedOwner?:string):Promise<number> {
  const target=db
  if(expectedOwner && ownerOf(target.name)!==expectedOwner) return Promise.resolve(0)
  const active=expiryJobs.get(target)
  if(active) return active
  const job=(async()=> {
    const now=Math.floor(Date.now()/1000)
    let total=0
    const expired=(value:{expiresAt?:number}|undefined)=>value?.expiresAt!=null && Number.isFinite(value.expiresAt) && value.expiresAt<=now
    while(target===db) {
      const memory=overlay(target.name).messages
      const query=target.messages.where('expiresAt').belowOrEqual(now)
      const persisted=await (memory.size ? query.filter(row=>!memory.has(row.id) || expired(memory.get(row.id))) : query).limit(200).primaryKeys()
      const ids=new Set(persisted)
      for(const row of memory.values()) {if(ids.size>=200)break;if(expired(row))ids.add(row.id)}
      if(!ids.size || target!==db) break
      const removed:{id:string;conversationId:string}[]=[]
      await target.transaction('rw',target.messages,target.messageMeta,target.conversationMeta,async()=> {
        const conversations=new Set<string>()
        for(const id of ids) {
          const row=await target.messages.get(id)
          const pending=memory.get(id)
          const value=pending ?? row
          // A concurrent restore/update can replace the old TTL before this
          // write transaction starts. Its current value always wins.
          if(!expired(value))continue
          cancelDeferredWrites('messages:'+id,ownerOf(target.name));memory.delete(id)
          const meta=await target.messageMeta.get(id)
          await target.messages.delete(id);await target.messageMeta.delete(id)
          const conversationId=meta?.conversationId ?? value!.conversationId
          conversations.add(conversationId);removed.push({id,conversationId})
        }
        for(const id of conversations)await refreshConversation(target,id)
      })
      total+=removed.length
      for(const row of removed)for(const listener of previewListeners)listener(row.conversationId,row.id)
      if(removed.length)notifyHistoryChanged()
      // Yield between batches; close/switch stops the next iteration.
      if(!removed.length)break
      await new Promise<void>(resolve=>setTimeout(resolve,0))
    }
    return total
  })().finally(()=>expiryJobs.delete(target))
  expiryJobs.set(target,job);return job
}

// A deleted preview must come from the full derived index, not an evictable UI cache.
export async function getConversationSummary(id:string):Promise<ConversationSummary|undefined> {
  const target=db,generation=dbOpenGeneration,key=getDbKey()
  const pending=[...overlay(target.name).messages.values()].filter(m=>m.conversationId===id)
  const meta=pending.length ? await target.transaction('r',target.messageMeta,()=>Dexie.waitFor(deriveConversation(target,id,pending))) : await target.conversationMeta.get(id)
  if (!meta) return undefined
  const memory=pending.find(m=>m.id===meta.lastId)
  const row=memory ?? await target.messages.get(meta.lastId)
  const lastMessage=row ? memory ?? await _maybeDecrypt(row) : undefined
  if(target!==db || generation!==dbOpenGeneration || key!==getDbKey()) return undefined
  return lastMessage ? {lastMessage,unreadCount:meta.unreadCount,hasOwnMessage:Boolean(meta.lastOwnId)} : undefined
}

/** Ultimo timestamp (epoch sec) di un messaggio inviato per ogni conversazione DM (content-free). */
export async function getLastOwnMessageTimestamps(): Promise<Record<string, number>> {
  const target = db, generation = dbOpenGeneration
  const out: Record<string, number> = {}
  const bump = (id: string, ts: number) => {
    const peer = id.toLowerCase()
    if (ts > (out[peer] ?? 0)) out[peer] = ts
  }
  for (const m of overlay(target.name).messages.values()) {
    if (m.isOwn && !m.groupId) bump(m.conversationId, messageTime(m))
  }
  const stored = await target.conversationMeta.toArray()
  for (const meta of stored) {
    if (!meta.lastOwnId) continue
    const ownMeta = await target.messageMeta.get(meta.lastOwnId)
    if (ownMeta && !ownMeta.groupId) bump(meta.conversationId, ownMeta.time)
  }
  if (target !== db || generation !== dbOpenGeneration) return {}
  return out
}

export async function getHistoryMessageId(conversationId:string,wireId:string):Promise<string|undefined> {
  const target=db,generation=dbOpenGeneration
  const pending=[...overlay(target.name).messages.values()].find(m=>m.conversationId===conversationId && (m.id===wireId || m.rumorId===wireId))
  let id=pending?.id
  if (!id) {
    const direct=await target.messages.get(wireId)
    if (direct?.conversationId===conversationId) id=direct.id
    else id=(await target.messages.where('rumorId').equals(wireId).filter(m=>m.conversationId===conversationId).first())?.id
  }
  if(target!==db || generation!==dbOpenGeneration) return undefined
  return id
}

// Persisted outbox is independent of the bounded live UI cache.
export async function getFailedMessagePage(id: string, after?: string): Promise<DecryptedMessage[]> {
  const target=db,generation=dbOpenGeneration
  const rows=await target.messageMeta.where('[conversationId+failed+id]')
    .between([id,1,after ?? Dexie.minKey],[id,1,Dexie.maxKey],!after,true).limit(100).toArray()
  const pending=[...overlay(target.name).messages.values()].filter(m=>m.conversationId===id && m.isOwn && m.sendState==='failed' && (!after || m.id>after))
  const raw:DecryptedMessage[]=[]
  for (const meta of rows) {const row=await target.messages.get(meta.id);if(row) raw.push(row)}
  const decoded=await _maybeDecryptAll(raw)
  if (target!==db || generation!==dbOpenGeneration) return []
  return mergeRows(decoded,new Map(pending.map(m=>[m.id,m])),m=>m.id).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,100)
}

export async function getConversationHistoryBoundary(id: string, initialUnread?:number): Promise<ConversationMeta | undefined> {
  const target=db
  const pending=[...overlay(target.name).messages.values()].filter(m=>m.conversationId===id)
  return target.transaction('r',target.messageMeta,target.conversationMeta,async()=> {
    const meta=pending.length ? await deriveConversation(target,id,pending) : await target.conversationMeta.get(id)
    if(!meta || meta.lastOwnId || initialUnread===undefined)return meta
    // Before the first sent message, preserve the session badge boundary. Use
    // index offsets, never a full history array or decrypted message bodies.
    const count=Math.min(meta.unreadCount,Math.max(0,Math.floor(initialUnread)))
    if(!Number.isFinite(count) || !count)return {...meta,firstUnreadId:undefined}
    const overrides=new Set(pending.map(m=>m.id))
    const extras=pending.map(m=>({id:m.id,time:messageTime(m)}))
    const skip=Math.max(0,count-1-extras.length)
    const rows=await target.messageMeta.where('[conversationId+own+time+id]')
      .between([id,0,Dexie.minKey,Dexie.minKey],[id,0,Dexie.maxKey,Dexie.maxKey],true,true)
      .reverse().filter(m=>!overrides.has(m.id)).offset(skip).limit(extras.length+1).toArray()
    const selected=[...rows,...extras].sort((a,b)=>-compareCursor(a,b))[count-1-skip]
    return {...meta,firstUnreadId:selected?.id}
  })
}

export async function getMessageHistoryPage(id: string, options: HistoryQuery = {}): Promise<HistoryPage> {
  const target=db,generation=dbOpenGeneration,key=getDbKey()
  const pending=[...overlay(target.name).messages.values()].filter(m=>m.conversationId===id)
  const page=await target.transaction('r',target.messages,target.messageMeta,()=>Dexie.waitFor(readHistoryPage(target,id,pending,options)))
  const decoded=await _maybeDecryptAll(page.messages.filter(m=>!pending.some(p=>p.id===m.id)))
  const overlayRows=page.messages.filter(m=>pending.some(p=>p.id===m.id))
  if (target!==db || generation!==dbOpenGeneration || key!==getDbKey()) throw new DOMException('Identity changed','AbortError')
  const wanted=new Set(page.messages.map(m=>m.id))
  return {...page,messages:mergeRows(decoded,new Map(overlayRows.filter(m=>wanted.has(m.id)).map(m=>[m.id,m])),m=>m.id)
    .sort((a,b)=>(Number.isFinite(a.createdAt)?a.createdAt:0)-(Number.isFinite(b.createdAt)?b.createdAt:0) || (a.id<b.id?-1:a.id>b.id?1:0))}
}

// --- API gruppi ---

export async function upsertGroup(group: GroupRecord): Promise<void> {
  await putWithOverlay('groups', group.groupId, group, _maybeEncryptGroup, ['group:' + group.groupId])
}

export async function getGroupById(groupId: string): Promise<GroupRecord | undefined> {
  const pending = overlay().groups.get(groupId)
  if (pending) return structuredClone(pending)
  return _maybeDecryptGroup(await db.groups.get(groupId))
}

export async function getAllGroups(): Promise<GroupRecord[]> {
  const rows = await db.groups.orderBy('lastMessageAt').reverse().toArray()
  const dec = await Promise.all(rows.map(r => _maybeDecryptGroup(r)))
  return mergeRows(dec.filter((g): g is GroupRecord => g !== undefined), overlay().groups, (g) => g.groupId).sort((a,b) => b.lastMessageAt - a.lastMessageAt)
}

export async function deleteGroup(groupId: string): Promise<void> {
  cancelDeferredWrites('restore', ownerOf())
  cancelDeferredWrites('group:' + groupId, ownerOf())
  nextDraftSeq('group:' + groupId)
  overlay().groups.delete(groupId)
  for (const [id, key] of overlay().groupKeys) if (key.groupId === groupId) overlay().groupKeys.delete(id)
  for (const [id, msg] of overlay().messages) if (msg.groupId === groupId) overlay().messages.delete(id)
  for (const [id, invite] of overlay().pendingGroupInvites) if (invite.groupId === groupId) overlay().pendingGroupInvites.delete(id)
  await db.transaction('rw', [db.groups, db.groupMembers, db.groupKeys, db.messages, db.messageMeta, db.conversationMeta, db.drafts, db.reactions], async () => {
    await db.groups.delete(groupId)
    await db.groupMembers.where('groupId').equals(groupId).delete()
    await db.groupKeys.where('groupId').equals(groupId).delete()
    await db.messages.where('groupId').equals(groupId).delete()
    await db.messageMeta.where('groupId').equals(groupId).delete()
    await db.drafts.delete('group:' + groupId)
    await db.reactions.where('context').equals('g:' + groupId).delete()
    await refreshConversation(db,groupId)
  })
  notifyHistoryChanged()
}

export async function incrementGroupUnread(groupId: string): Promise<void> {
  const pending = overlay().groups.get(groupId)
  if (pending) { await upsertGroup({ ...pending, unreadCount: pending.unreadCount + 1 }); return }
  await db.groups.where('groupId').equals(groupId).modify(g => { g.unreadCount++ })
}

// --- API membri di gruppo ---

export async function getMembersForGroup(groupId: string): Promise<GroupMemberRecord[]> {
  return db.groupMembers.where('groupId').equals(groupId).toArray()
}

export async function upsertGroupMembers(members: GroupMemberRecord[]): Promise<void> {
  await db.groupMembers.bulkPut(members)
}

// Applica una member list AUTORITATIVA (ricevuta da un admin noto via group_invite
// o kind:39101) come STATO COMPLETO: i membri locali non confermati dalla lista
// vengono RIMOSSI dal DB (replace, non merge). Senza questo, la rimozione di un
// membro non si propagava mai ai client degli altri membri (bulkPut è add-only) e
// l'ex-membro continuava a ricevere i messaggi Tipo A e a risultare membro.
// Ruoli e addedAt secondo planMemberListReplace (ruoli dalla lista, addedAt
// preservato per chi resta).
export async function replaceGroupMembers(groupId: string, members: GroupMemberRecord[]): Promise<void> {
  await db.transaction('rw', db.groupMembers, async () => {
    const current = await db.groupMembers.where('groupId').equals(groupId).toArray()
    const { stale, merged } = planMemberListReplace(current, members)
    if (stale.length) {
      await db.groupMembers.bulkDelete(stale.map(m => [m.groupId, m.pubkey] as [string, string]))
    }
    if (merged.length) await db.groupMembers.bulkPut(merged)
  })
}

export async function removeGroupMember(groupId: string, pubkey: string): Promise<void> {
  await db.groupMembers.delete([groupId, pubkey])
}

// --- API chiavi di gruppo ---
// Fix at-rest: keyHex viene cifrata con la DB key (stesso schema dei messaggi).
// Prima le chiavi Tipo B giacevano in CHIARO in IndexedDB anche con login nsec:
// chi legge il disco leggeva tutti i gruppi. Con NIP-07 (dbKey assente) resta il
// comportamento in chiaro, coerente con i messaggi. Retrocompat: i record legacy
// senza prefisso "enc:" vengono restituiti invariati da _decryptField.

async function _maybeEncryptGroupKey(rec: GroupKeyRecord): Promise<GroupKeyRecord> {
  const key = getDbKey()
  if (!key) return rec
  return { ...rec, keyHex: await _encryptField(rec.keyHex, key) }
}

// Metadati gruppo at-rest: cifra name e picture (i campi che rivelano l'identità
// del gruppo). groupId resta in chiaro (è la primary key, un UUID non sensibile);
// le pubkey dei membri NON sono cifrabili perché parte della PK di groupMembers
// (`[groupId+pubkey]`) e AES-GCM è randomizzato → romperebbe l'indice (limite
// strutturale documentato). access/timestamp/unreadCount restano in chiaro.
function normalizePendingRoster(p: NonNullable<GroupRecord['pendingRoster']>): NonNullable<GroupRecord['pendingRoster']> {
  return { senderPubkey: p.senderPubkey, createdAt: p.createdAt,
    members: p.members.map(m => ({ pubkey: m.pubkey, role: m.role })),
    ...(p.removed != null ? { removed: p.removed } : {}) }
}

async function _maybeEncryptGroup(rec: GroupRecord): Promise<GroupRecord> {
  if (rec.pendingRoster) rec = { ...rec, pendingRoster: normalizePendingRoster(rec.pendingRoster) }
  const key = getDbKey()
  if (!key) return rec
  const out: GroupRecord = { ...rec, name: await _encryptField(rec.name, key) }
  if (rec.picture != null) out.picture = await _encryptField(rec.picture, key)
  return out
}

async function _maybeDecryptGroup(rec: GroupRecord | undefined, key = getDbKey()): Promise<GroupRecord | undefined> {
  if (!rec) return undefined
  if (!key) {
    // Chiave assente ma name cifrato: non mostrare "enc:…", scarta finché rehydrate.
    if (typeof rec.name === 'string' && rec.name.startsWith(ENC_PREFIX)) return undefined
    return rec
  }
  try {
    const out: GroupRecord = { ...rec, name: await _decryptField(rec.name, key) }
    if (rec.picture != null) out.picture = await _decryptField(rec.picture, key)
    return out
  } catch {
    return undefined // record di un'altra identità / chiave errata
  }
}

async function _maybeDecryptGroupKey(rec: GroupKeyRecord | undefined, key = getDbKey()): Promise<GroupKeyRecord | undefined> {
  if (!rec) return undefined
  if (!key) return rec.keyHex.startsWith(ENC_PREFIX) ? undefined : rec
  try {
    return { ...rec, keyHex: await _decryptField(rec.keyHex, key) }
  } catch {
    // Record di un'altra identità (DB legacy condiviso) o chiave errata: scarta.
    return undefined
  }
}

export async function getCurrentGroupKey(groupId: string): Promise<GroupKeyRecord | undefined> {
  return (await getAllGroupKeys(groupId))[0]
}

export async function getGroupKey(groupId: string, keyVersion: number): Promise<GroupKeyRecord | undefined> {
  const pending = overlay().groupKeys.get(groupId + ':' + keyVersion)
  if (pending) return structuredClone(pending)
  return _maybeDecryptGroupKey(await db.groupKeys.get([groupId, keyVersion]))
}

export async function getAllGroupKeys(groupId: string): Promise<GroupKeyRecord[]> {
  const keys = await db.groupKeys.where('groupId').equals(groupId).sortBy('keyVersion')
  const decrypted = await Promise.all(keys.map(k => _maybeDecryptGroupKey(k)))
  const pending = new Map([...overlay().groupKeys].filter(([, key]) => key.groupId === groupId))
  return mergeRows(decrypted.filter((k): k is GroupKeyRecord => k !== undefined), pending, (k) => k.groupId + ':' + k.keyVersion).sort((a,b) => b.keyVersion - a.keyVersion)
}

export async function upsertGroupKey(key: GroupKeyRecord): Promise<void> {
  await putWithOverlay('groupKeys', key.groupId + ':' + key.keyVersion, key, _maybeEncryptGroupKey, ['group:' + key.groupId])
}

// --- API inviti di gruppo in attesa ---
// keyHex cifrata at-rest con lo stesso schema delle chiavi di gruppo: un invito
// in attesa contiene una chiave pienamente valida e ha la stessa sensibilità.

async function _maybeEncryptInvite(rec: PendingGroupInviteRecord): Promise<PendingGroupInviteRecord> {
  const key = getDbKey()
  if (!key) return rec
  return { ...rec, keyHex: await _encryptField(rec.keyHex, key) }
}

async function _maybeDecryptInvite(rec: PendingGroupInviteRecord | undefined, key = getDbKey()): Promise<PendingGroupInviteRecord | undefined> {
  if (!rec) return undefined
  if (!key) return rec.keyHex.startsWith(ENC_PREFIX) ? undefined : rec
  try {
    return { ...rec, keyHex: await _decryptField(rec.keyHex, key) }
  } catch {
    // Record di un'altra identità o chiave errata: scarta (come _maybeDecryptGroupKey).
    return undefined
  }
}

export async function upsertPendingGroupInvite(invite: PendingGroupInviteRecord): Promise<void> {
  await putWithOverlay('pendingGroupInvites', invite.groupId + ':' + invite.senderPubkey, invite, _maybeEncryptInvite, ['group:' + invite.groupId])
}

export async function getPendingGroupInvites(): Promise<PendingGroupInviteRecord[]> {
  const rows = await db.pendingGroupInvites.toArray()
  const decrypted = await Promise.all(rows.map(r => _maybeDecryptInvite(r)))
  return mergeRows(decrypted.filter((r): r is PendingGroupInviteRecord => r !== undefined), overlay().pendingGroupInvites, (r) => r.groupId + ':' + r.senderPubkey)
}

export async function deletePendingGroupInvite(groupId: string, senderPubkey: string): Promise<void> {
  const id = groupId + ':' + senderPubkey
  cancelDeferredWrites('pendingGroupInvites:' + id, ownerOf())
  overlay().pendingGroupInvites.delete(id)
  await db.pendingGroupInvites.delete([groupId, senderPubkey])
}

// Tutti gli inviti pendenti per un gruppo, da qualunque mittente. Usato quando il
// gruppo entra (accettazione, o self-copy su un altro dispositivo): l'invito non
// deve più comparire, a prescindere da chi l'aveva mandato.
export async function deletePendingGroupInvitesForGroup(groupId: string): Promise<void> {
  for (const [id, invite] of overlay().pendingGroupInvites) if (invite.groupId === groupId) {
    cancelDeferredWrites('pendingGroupInvites:' + id, ownerOf())
    overlay().pendingGroupInvites.delete(id)
  }
  await db.pendingGroupInvites.where('groupId').equals(groupId).delete()
}

// --- Storico chiamate (NIP-AC) ---
// Nessuna cifratura per-campo: la riga non contiene contenuto, solo metadati (con
// chi, quando, quanto), gli stessi che `messages` tiene già in chiaro nei propri
// indici. L'IndexedDB resta comunque cifrato at-rest dalla DB-key.

/** Idempotente per callId: una sessione può chiudersi per più vie (hangup incrociati). */
export async function saveCallRecord(record: CallRecord): Promise<void> {
  await db.calls.put(record)
  notifyCallsChanged()
}

/** Tutte le chiamate dell'identità corrente, dalla più recente. */
export async function getAllCalls(): Promise<CallRecord[]> {
  return db.calls.orderBy('startedAt').reverse().toArray()
}

/** Singolo record chiamata per `callId`. */
export async function getCallById(callId: string): Promise<CallRecord | undefined> {
  return db.calls.get(callId)
}

/**
 * Inserisce o fonde un record chiamata con le regole deterministiche cross-device.
 * Non declassa mai una chiamata già `answered`/`declined`.
 */
export async function upsertMergedCallRecord(
  record: CallRecord,
): Promise<{ record: CallRecord; inserted: boolean; changed: boolean }> {
  const clean = sanitizeCallRecord(record)
  if (!clean) throw new Error('Invalid CallRecord')
  const result = await db.transaction('rw', db.calls, async () => {
    const local = await db.calls.get(clean.callId)
    if (!local) {
      await db.calls.put(clean)
      return { record: clean, inserted: true, changed: true }
    }
    const merged = mergeCallRecord(local, clean)
    if (callRecordsEqual(local, merged)) {
      return { record: local, inserted: false, changed: false }
    }
    await db.calls.put(merged)
    return { record: merged, inserted: false, changed: true }
  })
  if (result.changed) notifyCallsChanged()
  return result
}

/** Merge batch dei record ricevuti via sync NIP-78. True se almeno una riga è cambiata. */
export async function mergeCallRecords(records: CallRecord[]): Promise<boolean> {
  if (records.length === 0) return false
  let changed = false
  await db.transaction('rw', db.calls, async () => {
    for (const raw of records) {
      const clean = sanitizeCallRecord(raw)
      if (!clean) continue
      const local = await db.calls.get(clean.callId)
      if (!local) {
        await db.calls.put(clean)
        changed = true
      } else {
        const merged = mergeCallRecord(local, clean)
        if (!callRecordsEqual(local, merged)) {
          await db.calls.put(merged)
          changed = true
        }
      }
    }
  })
  if (changed) notifyCallsChanged()
  return changed
}

/** Chiamate di una conversazione, dalla più vecchia: si fondono coi messaggi nel render. */
export async function getCallsByConversation(conversationId: string): Promise<CallRecord[]> {
  return db.calls.where('conversationId').equals(conversationId).sortBy('startedAt')
}

/**
 * Elimina lo storico chiamate di una conversazione. Va chiamata insieme a
 * deleteMessagesByConversation: se si cancella una chat ma restano le chiamate,
 * la conversazione riappare in elenco con le sole righe di chiamata.
 */
export async function deleteCallsByConversation(conversationId: string): Promise<void> {
  await db.calls.where('conversationId').equals(conversationId).delete()
  notifyCallsChanged()
}

/** Elimina le chiamate di una conversazione con `startedAt <= maxStartedAt` (tombstone `cleared`). */
export async function deleteCallsOlderThan(peerPubkey: string, maxStartedAt: number): Promise<boolean> {
  const peer = peerPubkey.toLowerCase()
  const count = await db.calls
    .where('conversationId')
    .equals(peer)
    .filter((c) => c.startedAt <= maxStartedAt)
    .delete()
  if (count > 0) notifyCallsChanged()
  return count > 0
}

// --- Bozze locali cifrate at-rest ---
// Mai scritte in chiaro su IndexedDB: senza chiave at-rest o su DB anonimo la
// scrittura viene saltata (il chiamante usa sessionStorage temporaneo).
let draftEpoch = 0
const draftSeq = new Map<string, number>()

function nextDraftSeq(key: string): number {
  const next = (draftSeq.get(key) ?? 0) + 1
  draftSeq.set(key, next)
  return next
}

function invalidateAllDrafts(): void {
  draftEpoch++
  draftSeq.clear()
}

export async function getDraft(key: string): Promise<string> {
  if (!key) return ''
  const target = db
  const dbKey = getDbKey()
  if (!dbKey || !target.name.startsWith(DB_PREFIX)) return ''
  const row = await target.drafts.get(key)
  if (!row || typeof row.content !== 'string' || !row.content.startsWith(ENC_PREFIX)) return ''
  if (target !== db || getDbKey() !== dbKey) return ''
  try {
    return await _decryptField(row.content, dbKey)
  } catch {
    return ''
  }
}

export async function saveDraft(key: string, text: string): Promise<boolean> {
  if (!key) return false
  if (!text) {
    await deleteDraft(key)
    return true
  }
  const target = db
  const dbKey = getDbKey()
  if (!dbKey || !target.name.startsWith(DB_PREFIX)) return false
  const epoch = draftEpoch
  const seq = nextDraftSeq(key)
  const encrypted = await _encryptField(text, dbKey)
  if (epoch !== draftEpoch || draftSeq.get(key) !== seq || target !== db || getDbKey() !== dbKey) return false
  await trackAtRestWrite(ownerOf(target.name), () => target.drafts.put({ key, content: encrypted, updatedAt: Date.now() }))
  return true
}

export async function deleteDraft(key: string): Promise<void> {
  if (!key) return
  nextDraftSeq(key)
  await db.drafts.delete(key)
}

export async function clearAllDrafts(): Promise<void> {
  invalidateAllDrafts()
  await db.drafts.clear()
}

export async function getAllDrafts(): Promise<Record<string, string>> {
  const target = db
  const dbKey = getDbKey()
  if (!dbKey || !target.name.startsWith(DB_PREFIX)) return {}
  const rows = await target.drafts.toArray()
  if (target !== db || getDbKey() !== dbKey) return {}
  const out: Record<string, string> = {}
  for (const row of rows) {
    if (!row || typeof row.content !== 'string' || !row.content.startsWith(ENC_PREFIX)) continue
    try {
      const dec = await _decryptField(row.content, dbKey)
      if (dec.trim().length > 0) out[row.key] = dec
    } catch {
      /* bozza illeggibile con la chiave corrente: scarta */
    }
  }
  if (target !== db || getDbKey() !== dbKey) return {}
  return out
}

const REACTION_HEX64_RE = /^[0-9a-f]{64}$/i
const MAX_REACTION_EMOJI_LEN = 32

function _validCanonicalReaction(r: unknown): r is CanonicalReaction {
  if (!r || typeof r !== 'object') return false
  const row = r as CanonicalReaction
  return (
    typeof row.rumorId === 'string' && row.rumorId.trim().length > 0 &&
    typeof row.context === 'string' && row.context.trim().length > 0 &&
    typeof row.senderPubkey === 'string' && REACTION_HEX64_RE.test(row.senderPubkey.trim()) &&
    typeof row.emoji === 'string' && row.emoji.length > 0 && row.emoji.length <= MAX_REACTION_EMOJI_LEN &&
    typeof row.ts === 'number' && Number.isFinite(row.ts) && row.ts > 0
  )
}

/** Persists a NIP-25 reaction with LWW ordering and at-rest encryption when unlocked. */
export async function saveReaction(row: CanonicalReaction): Promise<void> {
  if (!_validCanonicalReaction(row)) return
  const target = db
  if (!target.name.startsWith(DB_PREFIX)) return
  const cleanRow: CanonicalReaction = {
    rumorId: row.rumorId.trim(),
    context: row.context.trim(),
    senderPubkey: row.senderPubkey.trim().toLowerCase(),
    emoji: row.emoji,
    ts: row.ts,
  }
  const run = async (isCurrent: () => boolean): Promise<void> => {
    if (!isCurrent() || db !== target) return
    const dbKey = getDbKey()
    if (!dbKey && _atRestDefer()) {
      deferWrite(run, { owner: ownerOf(target.name), tags: ['reactions'] })
      return
    }
    const existing = await target.reactions.get([cleanRow.rumorId, cleanRow.context, cleanRow.senderPubkey])
    if (existing && cleanRow.ts < existing.ts) return
    const storedEmoji = dbKey ? await _encryptField(cleanRow.emoji, dbKey) : cleanRow.emoji
    if (!isCurrent() || db !== target || getDbKey() !== dbKey) return
    await trackAtRestWrite(ownerOf(target.name), () =>
      target.reactions.put({
        rumorId: cleanRow.rumorId,
        context: cleanRow.context,
        senderPubkey: cleanRow.senderPubkey,
        emoji: storedEmoji,
        ts: cleanRow.ts,
      }),
    )
  }
  if (_atRestDefer()) {
    deferWrite(run, { owner: ownerOf(target.name), tags: ['reactions'] })
    return
  }
  await run(() => db === target)
}

/** Removes all persisted reactions by `senderPubkey` on `rumorId`. */
export async function deleteReaction(rumorId: string, senderPubkey: string): Promise<void> {
  if (!rumorId || !senderPubkey) return
  const target = db
  if (!target.name.startsWith(DB_PREFIX)) return
  const sender = senderPubkey.trim().toLowerCase()
  const rows = await target.reactions.where('rumorId').equals(rumorId).toArray()
  const keysToDelete = rows
    .filter((r) => r.senderPubkey === sender)
    .map((r): [string, string, string] => [r.rumorId, r.context, r.senderPubkey])
  if (keysToDelete.length > 0) {
    await target.reactions.bulkDelete(keysToDelete)
  }
}

/** Removes all persisted reactions belonging to a conversation context (`dm:<peer>` or `g:<groupId>`). */
export async function deleteReactionsForContext(context: string): Promise<void> {
  if (!context) return
  const target = db
  if (!target.name.startsWith(DB_PREFIX)) return
  await target.reactions.where('context').equals(context).delete()
}

/** Reads and decrypts all persisted NIP-25 reactions for the active identity. */
export async function getAllReactions(): Promise<CanonicalReaction[]> {
  const target = db
  if (!target.name.startsWith(DB_PREFIX)) return []
  const dbKey = getDbKey()
  const rows = await target.reactions.toArray()
  if (target !== db || getDbKey() !== dbKey) return []
  const out: CanonicalReaction[] = []
  for (const row of rows) {
    if (!row || typeof row.emoji !== 'string') continue
    let emoji = row.emoji
    if (emoji.startsWith(ENC_PREFIX)) {
      if (!dbKey) continue
      try {
        emoji = await _decryptField(emoji, dbKey)
      } catch {
        continue
      }
    }
    const candidate: CanonicalReaction = {
      rumorId: row.rumorId,
      context: row.context,
      senderPubkey: row.senderPubkey,
      emoji,
      ts: row.ts,
    }
    if (_validCanonicalReaction(candidate)) out.push(candidate)
  }
  if (target !== db || getDbKey() !== dbKey) return []
  return out
}
