// Sync cross-device dello storico chiamate via NIP-78 (kind:30078, d="flectos/calls"),
// cifrato NIP-44 verso sé. Stessa architettura di `backup/pointer.ts`: ancora sui
// DEFAULT_RELAYS + relay dell'utente + propria inbox, anti-loop via digest canonico,
// debounce sulle scritture e timestamp monotonico.
//
// NON importare dai punti di ingresso eager (landing): vive solo nella shell chat.

import { SimplePool, verifyEvent, type Event, type EventTemplate } from 'nostr-tools'
import { useRelayStore, DEFAULT_RELAYS } from '../../store/relayStore'
import type { LoginMethod } from '../../store/authStore'
import { inboxRelayUrl, hasActiveInbox, publishEventToInbox } from '../nostr/inbox'
import { signEventAny, encryptSelf, decryptSelf } from '../nostr/nip51Mute'
import { getDbKey } from '../crypto/keys'
import { getAllCalls, mergeCallRecords, deleteCallsOlderThan } from '../db/database'
import {
  CALL_HISTORY_KIND,
  CALL_HISTORY_D,
  serializeCallHistoryPayload,
  parseCallHistoryPayload,
  mergeCallLists,
  type CallRecord,
} from './callHistory'

const PUSH_DEBOUNCE_MS = 1_500
const REPUSH_DEBOUNCE_MS = 2_500
const MAX_FUTURE_DRIFT_SEC = 300
const HEX64 = /^[0-9a-f]{64}$/i
const ENC_PREFIX = 'enc:'

const clearedCache = new Map<string, Record<string, number>>()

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

function sanitizeClearedObject(parsed: unknown): Record<string, number> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (HEX64.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k.toLowerCase()] = Math.floor(v)
    }
  }
  return out
}

interface SyncConfig {
  selfPubkey: string
  loginMethod: LoginMethod
}

let activeConfig: SyncConfig | null = null
let lastSeenRemoteCreatedAt = 0
let lastPublishedDigest: string | null = null
let pushTimer: ReturnType<typeof setTimeout> | null = null
let pushInFlight = false
let pushQueued = false

function clearedStorageKey(pubkey: string): string {
  return `flectos-calls-cleared:${pubkey.slice(0, 16).toLowerCase()}`
}

function readClearedMap(pubkey: string): Record<string, number> {
  const cached = clearedCache.get(pubkey.toLowerCase())
  if (cached) return { ...cached }
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(clearedStorageKey(pubkey))
    if (!raw || raw.startsWith(ENC_PREFIX)) return {}
    const parsed = sanitizeClearedObject(JSON.parse(raw) as unknown)
    clearedCache.set(pubkey.toLowerCase(), parsed)
    return { ...parsed }
  } catch {
    return {}
  }
}

async function readClearedMapAsync(pubkey: string): Promise<Record<string, number>> {
  const norm = pubkey.toLowerCase()
  try {
    if (typeof localStorage === 'undefined') return { ...(clearedCache.get(norm) ?? {}) }
    const raw = localStorage.getItem(clearedStorageKey(pubkey))
    if (!raw) return { ...(clearedCache.get(norm) ?? {}) }
    if (raw.startsWith(ENC_PREFIX)) {
      const key = getDbKey()
      if (!key) return { ...(clearedCache.get(norm) ?? {}) }
      const packed = b64ToU8(raw.slice(ENC_PREFIX.length))
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12) }, key, packed.slice(12))
      const map = sanitizeClearedObject(JSON.parse(new TextDecoder().decode(pt)) as unknown)
      clearedCache.set(norm, map)
      return { ...map }
    }
    const legacy = sanitizeClearedObject(JSON.parse(raw) as unknown)
    clearedCache.set(norm, legacy)
    // Read-once migration from plaintext to AES-GCM encrypted storage when DB key is ready.
    await writeClearedMapAsync(pubkey, legacy)
    return { ...legacy }
  } catch {
    return { ...(clearedCache.get(norm) ?? {}) }
  }
}

async function writeClearedMapAsync(pubkey: string, map: Record<string, number>): Promise<void> {
  const norm = pubkey.toLowerCase()
  clearedCache.set(norm, { ...map })
  try {
    if (typeof localStorage === 'undefined') return
    const keyName = clearedStorageKey(pubkey)
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(keyName)
      return
    }
    const dbKey = getDbKey()
    if (!dbKey) {
      // Never overwrite an already-encrypted blob with plaintext before DB key unlocks.
      const existing = localStorage.getItem(keyName)
      if (existing?.startsWith(ENC_PREFIX)) return
      localStorage.setItem(keyName, JSON.stringify(map))
      return
    }
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      dbKey,
      new TextEncoder().encode(JSON.stringify(map)),
    )
    const packed = new Uint8Array(12 + ct.byteLength)
    packed.set(iv, 0)
    packed.set(new Uint8Array(ct), 12)
    localStorage.setItem(keyName, ENC_PREFIX + u8ToB64(packed))
  } catch { /* ignore quota/privacy errors */ }
}

function writeClearedMap(pubkey: string, map: Record<string, number>): void {
  clearedCache.set(pubkey.toLowerCase(), { ...map })
  void writeClearedMapAsync(pubkey, map)
}

function getCallHistoryRelays(pubkey: string): string[] {
  const user = useRelayStore.getState().relays
  const inbox = inboxRelayUrl(pubkey)
  return [...new Set([...DEFAULT_RELAYS, ...user, ...(inbox ? [inbox] : [])])]
}

function getPublicCallHistoryRelays(pubkey: string): string[] {
  const user = useRelayStore.getState().relays
  const inbox = inboxRelayUrl(pubkey).toLowerCase()
  return [...new Set([...DEFAULT_RELAYS, ...user])].filter(
    (u) => !inbox || u.toLowerCase() !== inbox,
  )
}

function clearedMapsDiffer(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if ((a[k] ?? 0) !== (b[k] ?? 0)) return true
  }
  return false
}

export function configureCallHistorySync(cfg: SyncConfig | null): void {
  if (pushTimer) {
    clearTimeout(pushTimer)
    pushTimer = null
  }
  if (!cfg || activeConfig?.selfPubkey !== cfg.selfPubkey) {
    lastSeenRemoteCreatedAt = 0
    lastPublishedDigest = null
  }
  pushQueued = false
  activeConfig = cfg
}

export function clearCallHistorySyncState(pubkey?: string): void {
  const target = pubkey ?? activeConfig?.selfPubkey
  if (pushTimer) {
    clearTimeout(pushTimer)
    pushTimer = null
  }
  lastSeenRemoteCreatedAt = 0
  lastPublishedDigest = null
  pushQueued = false
  if (target) {
    clearedCache.delete(target.toLowerCase())
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(clearedStorageKey(target))
    } catch { /* ignore */ }
  }
  if (!pubkey || activeConfig?.selfPubkey === pubkey) activeConfig = null
}

export function isCallClearedForPeer(peerPubkey: string, startedAt: number): boolean {
  const pubkey = activeConfig?.selfPubkey
  if (!pubkey) return false
  const cleared = readClearedMap(pubkey)
  return startedAt <= (cleared[peerPubkey.toLowerCase()] ?? 0)
}

export function recordConversationCallsCleared(peerPubkey: string): void {
  const pubkey = activeConfig?.selfPubkey
  if (!pubkey || !HEX64.test(peerPubkey)) return
  const key = peerPubkey.toLowerCase()
  const cleared = readClearedMap(pubkey)
  const now = Math.floor(Date.now() / 1000)
  cleared[key] = Math.max(cleared[key] ?? 0, now)
  writeClearedMap(pubkey, cleared)
  schedulePushCallHistory()
}

export function schedulePushCallHistory(delayMs: number = PUSH_DEBOUNCE_MS): void {
  if (!activeConfig) return
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushTimer = null
    void flushPushCallHistory()
  }, delayMs)
}

async function flushPushCallHistory(): Promise<void> {
  const cfg = activeConfig
  if (!cfg) return
  if (pushInFlight) {
    pushQueued = true
    return
  }
  pushInFlight = true
  try {
    const publicRelays = getPublicCallHistoryRelays(cfg.selfPubkey)
    const inboxActive = hasActiveInbox(cfg.selfPubkey)
    if (publicRelays.length === 0 && !inboxActive) return

    const calls = await getAllCalls()
    const cleared = await readClearedMapAsync(cfg.selfPubkey)
    // Mai sovrascrivere lo storico remoto con uno snapshot completamente vuoto.
    if (calls.length === 0 && Object.keys(cleared).length === 0) return

    const payload = serializeCallHistoryPayload(calls, cleared)
    if (payload === lastPublishedDigest) return

    const content = await encryptSelf(payload, cfg.selfPubkey, cfg.loginMethod)
    const nowSec = Math.floor(Date.now() / 1000)
    const createdAt = Math.max(nowSec, lastSeenRemoteCreatedAt + 1)
    const tmpl: EventTemplate = {
      kind: CALL_HISTORY_KIND,
      content,
      created_at: createdAt,
      tags: [['d', CALL_HISTORY_D]],
    }
    const signed = await signEventAny(tmpl, cfg.loginMethod)
    if (activeConfig?.selfPubkey !== cfg.selfPubkey) return

    const publishPublic = async (): Promise<boolean> => {
      if (publicRelays.length === 0) return false
      const pool = new SimplePool()
      try {
        const results = await Promise.allSettled(pool.publish(publicRelays, signed))
        return results.some((r) => r.status === 'fulfilled')
      } finally {
        pool.close(publicRelays)
      }
    }
    const [poolAccepted, inboxAccepted] = await Promise.all([
      publishPublic(),
      inboxActive
        ? publishEventToInbox(cfg.selfPubkey, cfg.loginMethod, signed)
        : Promise.resolve(false),
    ])
    if (poolAccepted || inboxAccepted) {
      lastSeenRemoteCreatedAt = Math.max(lastSeenRemoteCreatedAt, signed.created_at)
      lastPublishedDigest = payload
    }
  } catch (e) {
    console.debug('[calls-sync] push flectos/calls fallito:', e)
  } finally {
    pushInFlight = false
    if (pushQueued && activeConfig) {
      pushQueued = false
      schedulePushCallHistory()
    }
  }
}

export async function handleRemoteCallHistoryEvent(event: Event): Promise<void> {
  const cfg = activeConfig
  if (!cfg) return
  if (event.kind !== CALL_HISTORY_KIND) return
  if (event.pubkey !== cfg.selfPubkey) return
  const dTag = event.tags.find((t) => t[0] === 'd')?.[1]
  if (dTag !== CALL_HISTORY_D) return
  if (!event.content || event.content.includes('?iv=')) return
  if (
    !verifyEvent({
      id: event.id,
      pubkey: event.pubkey,
      created_at: event.created_at,
      kind: event.kind,
      tags: event.tags,
      content: event.content,
      sig: event.sig,
    })
  ) return

  try {
    const plaintext = await decryptSelf(event.content, cfg.selfPubkey, cfg.loginMethod)
    if (activeConfig?.selfPubkey !== cfg.selfPubkey) return
    const parsed = parseCallHistoryPayload(plaintext)
    if (!parsed) return

    const boundedCreatedAt = Math.min(
      event.created_at,
      Math.floor(Date.now() / 1000) + MAX_FUTURE_DRIFT_SEC,
    )
    if (boundedCreatedAt > lastSeenRemoteCreatedAt) {
      lastSeenRemoteCreatedAt = boundedCreatedAt
    }

    // Merge monotonico dei tombstone `cleared`.
    const localCleared = await readClearedMapAsync(cfg.selfPubkey)
    const mergedCleared: Record<string, number> = { ...localCleared }
    let clearedChanged = false
    for (const [peer, ts] of Object.entries(parsed.cleared)) {
      if (ts > (mergedCleared[peer] ?? 0)) {
        mergedCleared[peer] = ts
        clearedChanged = true
      }
    }
    if (clearedChanged) await writeClearedMapAsync(cfg.selfPubkey, mergedCleared)

    for (const [peer, ts] of Object.entries(mergedCleared)) {
      await deleteCallsOlderThan(peer, ts)
    }

    const remoteCalls: CallRecord[] = parsed.calls.filter(
      (c) => c.startedAt > (mergedCleared[c.peerPubkey] ?? 0),
    )
    if (remoteCalls.length > 0) {
      await mergeCallRecords(remoteCalls)
    }

    const localAfter = await getAllCalls()
    const mergedDigest = serializeCallHistoryPayload(localAfter, mergedCleared)
    const remoteDigest = serializeCallHistoryPayload(parsed.calls, parsed.cleared)
    if (mergedDigest === remoteDigest) {
      lastPublishedDigest = mergedDigest
      return
    }

    const localAheadOnCleared = clearedMapsDiffer(mergedCleared, parsed.cleared)
    const localOnlyOrStronger =
      serializeCallHistoryPayload(mergeCallLists(localAfter, parsed.calls, mergedCleared), mergedCleared) !==
      remoteDigest

    if ((localAheadOnCleared || localOnlyOrStronger) && mergedDigest !== lastPublishedDigest) {
      schedulePushCallHistory(REPUSH_DEBOUNCE_MS)
    }
  } catch (e) {
    console.debug('[calls-sync] lettura flectos/calls fallita:', e)
  }
}

export async function pullCallHistoryOnce(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  const relays = getCallHistoryRelays(pubkey)
  if (relays.length === 0) return
  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, {
      kinds: [CALL_HISTORY_KIND],
      authors: [pubkey],
      '#d': [CALL_HISTORY_D],
    })
    if (ev && activeConfig?.selfPubkey === pubkey && activeConfig.loginMethod === loginMethod) {
      await handleRemoteCallHistoryEvent(ev)
    }
  } catch (e) {
    console.debug('[calls-sync] pull flectos/calls fallito:', e)
  } finally {
    pool.close(relays)
  }
}
