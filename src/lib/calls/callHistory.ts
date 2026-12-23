// Storico delle chiamate: righe locali in IndexedDB, mostrate in linea nella chat
// ("Chiamata persa", "In uscita · 00:42"), sincronizzate cross-device tramite
// NIP-78 cifrato verso sé (`kind:30078`, `d="flectos/calls"`), traccia chiamata
// persa offline (rumor `kind:25056` in NIP-59 `kind:1059`) e Backup canonico v2.
//
// Nessuna cifratura per-campo: qui non c'è contenuto, solo metadati (con chi,
// quando, quanto). Sono gli stessi dati che la tabella `messages` tiene già in
// chiaro nei suoi indici (conversationId, senderPubkey), e l'intero IndexedDB è
// comunque cifrato at-rest dalla DB-key.
//
// Le operazioni sul DB stanno in db/database.ts (saveCallRecord,
// upsertMergedCallRecord, mergeCallRecords, getCallsByConversation, getAllCalls,
// deleteCallsByConversation, deleteCallsOlderThan), non qui: `db` è privato di
// quel modulo e viene RIASSEGNATO al cambio identità.
import type { CallDirection, CallEndInfo, CallEndReason } from './callSession'
import type { CallType } from './nipAC'

export type CallOutcome = 'answered' | 'missed' | 'declined' | 'cancelled' | 'failed'

export const CALL_HISTORY_KIND = 30078
export const CALL_HISTORY_D = 'flectos/calls'
export const KIND_CALL_MISSED_TRACE = 25056
export const MAX_SYNCED_CALLS = 200
export const MAX_CLEARED_PEERS = 200
export const MAX_CALL_HISTORY_PAYLOAD_BYTES = 58_000
export const MISSED_TRACE_NOTIFY_MAX_AGE_SEC = 24 * 60 * 60

const HEX64 = /^[0-9a-f]{64}$/i
const VALID_DIRECTIONS = new Set<CallDirection>(['in', 'out'])
const VALID_OUTCOMES = new Set<CallOutcome>(['answered', 'missed', 'declined', 'cancelled', 'failed'])
const VALID_MEDIA = new Set<CallType>(['voice', 'video'])

const OUTCOME_RANK: Record<CallOutcome, number> = {
  answered: 5,
  declined: 4,
  cancelled: 3,
  missed: 2,
  failed: 1,
}

export interface CallRecord {
  callId: string
  /** Pubkey del contatto: stessa convenzione di DecryptedMessage.conversationId per i DM. */
  conversationId: string
  peerPubkey: string
  direction: CallDirection
  outcome: CallOutcome
  media: CallType
  /** Epoch secondi dell'inizio (squillo), non della connessione. */
  startedAt: number
  durationSec: number
  /** Il media è passato dal TURN (o è stato forzato a passarci). */
  relayUsed: boolean
  /**
   * Il nostro indirizzo era già stato consegnato al peer.
   *
   * Opzionale perché i record salvati prima che esistesse non ce l'hanno: lì
   * vale `undefined`, che significa "non si sa", e in quel caso la UI non deve
   * affermare nulla, in nessuna delle due direzioni.
   */
  addressExposed?: boolean
}

export interface ParsedCallHistory {
  calls: CallRecord[]
  cleared: Record<string, number>
}

export interface MissedCallTrace {
  callId: string
  media: CallType
  startedAt: number
}

/**
 * Traduce l'esito tecnico della sessione in quello che l'utente legge in chat.
 * Puro ed esportato per i test.
 */
export function outcomeFor(direction: CallDirection, reason: CallEndReason, answered: boolean): CallOutcome {
  if (answered) return 'answered'
  switch (reason) {
    case 'failed':
      return 'failed'
    case 'rejected-local':
    case 'rejected-remote':
      return 'declined'
    case 'hangup-local':
      // Non risposta e chiusa da noi: in uscita l'abbiamo annullata noi; in
      // entrata significa che abbiamo scartato lo squillo senza mandare il 25054.
      return direction === 'out' ? 'cancelled' : 'declined'
    case 'hangup-remote':
      // L'altro ha chiuso mentre squillava: per chi riceveva è una persa, per chi
      // chiamava è l'altro che ha annullato.
      return direction === 'in' ? 'missed' : 'cancelled'
    case 'timeout':
    case 'glare-lost':
    default:
      return 'missed'
  }
}

export function buildCallRecord(params: {
  callId: string
  peerPubkey: string
  direction: CallDirection
  media: CallType
  startedAt: number
  end: CallEndInfo
}): CallRecord {
  const peer = params.peerPubkey.toLowerCase()
  return {
    callId: params.callId,
    conversationId: peer,
    peerPubkey: peer,
    direction: params.direction,
    outcome: outcomeFor(params.direction, params.end.reason, params.end.answered),
    media: params.media,
    startedAt: params.startedAt,
    durationSec: params.end.durationSec,
    relayUsed: params.end.relayUsed,
    addressExposed: params.end.addressExposed,
  }
}

/**
 * Merge deterministico di due record con lo stesso `callId` (parità Android).
 * Precedenza esiti: answered (5) > declined (4) > cancelled (3) > missed (2) > failed (1).
 */
export function mergeCallRecord(local: CallRecord, remote: CallRecord): CallRecord {
  const localRank = OUTCOME_RANK[local.outcome] ?? 0
  const remoteRank = OUTCOME_RANK[remote.outcome] ?? 0
  const remoteWins = remoteRank > localRank
  const startedAt =
    local.startedAt > 0 && remote.startedAt > 0
      ? Math.min(local.startedAt, remote.startedAt)
      : local.startedAt > 0
        ? local.startedAt
        : remote.startedAt
  const peer = (local.peerPubkey || remote.peerPubkey).toLowerCase()
  const merged: CallRecord = {
    callId: local.callId,
    conversationId: peer,
    peerPubkey: peer,
    direction: remoteWins ? remote.direction : local.direction,
    outcome: remoteWins ? remote.outcome : local.outcome,
    media: local.media === 'video' || remote.media === 'video' ? 'video' : 'voice',
    startedAt,
    durationSec: Math.max(local.durationSec || 0, remote.durationSec || 0),
    relayUsed: Boolean(local.relayUsed || remote.relayUsed),
  }
  const addressExposed =
    local.addressExposed !== undefined ? local.addressExposed : remote.addressExposed
  if (addressExposed !== undefined) merged.addressExposed = addressExposed
  return merged
}

/** True se due record hanno gli stessi campi osservabili. */
export function callRecordsEqual(a: CallRecord, b: CallRecord): boolean {
  return (
    a.callId === b.callId &&
    a.conversationId === b.conversationId &&
    a.peerPubkey === b.peerPubkey &&
    a.direction === b.direction &&
    a.outcome === b.outcome &&
    a.media === b.media &&
    a.startedAt === b.startedAt &&
    a.durationSec === b.durationSec &&
    a.relayUsed === b.relayUsed &&
    a.addressExposed === b.addressExposed
  )
}

/** Valida e normalizza una riga grezza proveniente da relay/backup. */
export function sanitizeCallRecord(raw: unknown): CallRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.callId !== 'string' || r.callId.length === 0 || r.callId.length > 128) return null
  if (typeof r.peerPubkey !== 'string' || !HEX64.test(r.peerPubkey)) return null
  if (typeof r.direction !== 'string' || !VALID_DIRECTIONS.has(r.direction as CallDirection)) return null
  if (typeof r.outcome !== 'string' || !VALID_OUTCOMES.has(r.outcome as CallOutcome)) return null
  if (typeof r.media !== 'string' || !VALID_MEDIA.has(r.media as CallType)) return null
  if (typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt) || r.startedAt <= 0) return null
  if (typeof r.durationSec !== 'number' || !Number.isFinite(r.durationSec) || r.durationSec < 0) return null

  const peer = r.peerPubkey.toLowerCase()
  const out: CallRecord = {
    callId: r.callId,
    conversationId: peer,
    peerPubkey: peer,
    direction: r.direction as CallDirection,
    outcome: r.outcome as CallOutcome,
    media: r.media as CallType,
    startedAt: Math.floor(r.startedAt),
    durationSec: Math.floor(r.durationSec),
    relayUsed: Boolean(r.relayUsed),
  }
  if (typeof r.addressExposed === 'boolean') out.addressExposed = r.addressExposed
  return out
}

function sanitizeClearedMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (HEX64.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k.toLowerCase()] = Math.floor(v)
    }
  }
  return out
}

function trimClearedMap(cleared: Record<string, number>): Record<string, number> {
  const entries = Object.entries(sanitizeClearedMap(cleared))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_CLEARED_PEERS)
  const out: Record<string, number> = {}
  for (const [peer, ts] of entries) out[peer] = ts
  return out
}

/** Merge deterministico di due liste di chiamate, opzionalmente filtrato da `cleared`. */
export function mergeCallLists(
  local: CallRecord[],
  remote: CallRecord[],
  cleared: Record<string, number> = {},
): CallRecord[] {
  const map = new Map<string, CallRecord>()
  for (const c of [...local, ...remote]) {
    const clean = sanitizeCallRecord(c)
    if (!clean) continue
    if (clean.startedAt <= (cleared[clean.peerPubkey] ?? 0)) continue
    const prev = map.get(clean.callId)
    map.set(clean.callId, prev ? mergeCallRecord(prev, clean) : clean)
  }
  return [...map.values()].sort(
    (a, b) => b.startedAt - a.startedAt || a.callId.localeCompare(b.callId),
  )
}

function wireCall(c: CallRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    callId: c.callId,
    peerPubkey: c.peerPubkey.toLowerCase(),
    direction: c.direction,
    outcome: c.outcome,
    media: c.media,
    startedAt: Math.floor(c.startedAt),
    durationSec: Math.floor(c.durationSec),
    relayUsed: Boolean(c.relayUsed),
  }
  if (typeof c.addressExposed === 'boolean') out.addressExposed = c.addressExposed
  return out
}

const textEncoder = new TextEncoder()

/**
 * Serializza lo snapshot `flectos/calls` rispettando il tetto NIP-44 (<= 58 KB UTF-8).
 * Filtra via i record coperti da `cleared`, ordina per `startedAt DESC`, tronca a
 * `MAX_SYNCED_CALLS` e poi riduce i record più vecchi se serve a restare nel budget.
 */
export function serializeCallHistoryPayload(
  calls: CallRecord[],
  cleared: Record<string, number>,
): string {
  const trimmedCleared = trimClearedMap(cleared)
  const filtered = mergeCallLists(calls, [], trimmedCleared).slice(0, MAX_SYNCED_CALLS)
  let count = filtered.length
  while (true) {
    const payload = JSON.stringify({
      v: 1,
      calls: filtered.slice(0, count).map(wireCall),
      cleared: trimmedCleared,
    })
    if (textEncoder.encode(payload).byteLength <= MAX_CALL_HISTORY_PAYLOAD_BYTES || count === 0) {
      return payload
    }
    count = count > 20 ? count - 10 : count - 1
  }
}

/** Parsea e valida il JSON decifrato di `kind:30078` `d="flectos/calls"`. */
export function parseCallHistoryPayload(json: string): ParsedCallHistory | null {
  let obj: unknown
  try {
    obj = JSON.parse(json)
  } catch {
    return null
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const o = obj as Record<string, unknown>
  if (o.v !== 1) return null
  if (!Array.isArray(o.calls)) return null
  const cleared = trimClearedMap((o.cleared ?? {}) as Record<string, number>)
  const calls: CallRecord[] = []
  for (const raw of o.calls) {
    const rec = sanitizeCallRecord(raw)
    if (!rec) continue
    if (rec.startedAt <= (cleared[rec.peerPubkey] ?? 0)) continue
    calls.push(rec)
  }
  return { calls: mergeCallLists(calls, [], cleared).slice(0, MAX_SYNCED_CALLS), cleared }
}

/** Costruisce il content JSON del rumor `kind:25056` ("call_missed"). */
export function buildMissedCallTraceContent(params: {
  callId: string
  media: CallType
  startedAt: number
}): string {
  return JSON.stringify({
    __flectosCtrl: 1,
    ctrl: 'call_missed',
    callId: params.callId,
    media: params.media,
    startedAt: Math.floor(params.startedAt),
  })
}

/** Valida il content JSON del rumor `kind:25056` ("call_missed"). */
export function parseMissedCallTrace(
  content: string,
  fallbackCreatedAt: number,
): MissedCallTrace | null {
  let obj: unknown
  try {
    obj = JSON.parse(content)
  } catch {
    return null
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const o = obj as Record<string, unknown>
  if (o.__flectosCtrl !== 1 || o.ctrl !== 'call_missed') return null
  if (typeof o.callId !== 'string' || o.callId.length < 8 || o.callId.length > 128) return null
  if (typeof o.media !== 'string' || !VALID_MEDIA.has(o.media as CallType)) return null
  const rawTs = typeof o.startedAt === 'number' && Number.isFinite(o.startedAt) && o.startedAt > 0
    ? Math.floor(o.startedAt)
    : Math.floor(fallbackCreatedAt)
  if (!Number.isFinite(rawTs) || rawTs <= 0) return null
  return {
    callId: o.callId,
    media: o.media as CallType,
    startedAt: rawTs,
  }
}

/** True se il chiamante deve inviare una traccia di chiamata persa offline al destinatario. */
export function shouldSendMissedCallTrace(direction: CallDirection, end: CallEndInfo): boolean {
  return direction === 'out' && !end.answered && (end.reason === 'timeout' || end.reason === 'hangup-local')
}
