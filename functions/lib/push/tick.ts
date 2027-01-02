// Cron-poll del push gateway (Fase 3): per ogni pubkey registrata interroga i
// relay per i kind:1059 e, se ci sono ID nuovi (non ancora notificati a quel
// device), invia un push VUOTO. Chiamato da /api/cron. Anti-spam naturale: al più
// un push per device a giro (~1 min). Spec: design interno Fase 3 §3.3.

import type { Env } from '../db'
import { parsePushRelays } from './relays'
import { fetchRecentGiftWrapIds } from './relayScan'
import { sendEmptyWebPush, type VapidConfig, type WebPushResult } from './webpush'
import { isFcmEndpoint, parseFcmConfig, sendFcmWake, type FcmConfig } from './fcm'
import { checkEntitlement } from '../pay/entitlement'
import { mescola } from '../casuale'

const SEEN_CAP = 50
const MAX_DEVICES_PER_TICK = 200
const MAX_SUBREQUESTS_PER_TICK = 36
const TICK_BUDGET_MS = 45_000
const USER_CONCURRENCY = 4
const DEVICE_CONCURRENCY = 4

/** Await every worker, including on failure, so no sends outlive the caller. */
async function forEachBounded<T>(items: T[], concurrency: number, action: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) await action(items[cursor++])
  }))
  const failed = results.find(r => r.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason
}

/** Config VAPID dall'ambiente, o null se il push non è configurato. */
export function getVapidConfig(env: Env): VapidConfig | null {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return null
  return {
    publicKey: env.VAPID_PUBLIC,
    privateKey: env.VAPID_PRIVATE,
    subject: env.VAPID_SUBJECT || 'mailto:admin@flectos.com',
  }
}

/** Service account FCM dall'ambiente, o null: senza, i dispositivi FCM si saltano. */
export function getFcmConfig(env: Env): FcmConfig | null {
  return parseFcmConfig(env.FCM_SERVICE_ACCOUNT)
}

/**
 * Decisione PURA del dedup: dati gli ID recenti e quelli già visti, dice se
 * svegliare il device e qual è il nuovo set (fresh davanti, cappato). Testabile.
 */
export function planPush(recentIds: string[], seenIds: string[], cap = SEEN_CAP): { shouldPush: boolean; newSeen: string[] } {
  const seen = new Set(seenIds)
  const fresh = recentIds.filter((id) => !seen.has(id))
  if (fresh.length === 0) return { shouldPush: false, newSeen: seenIds }
  return { shouldPush: true, newSeen: [...fresh, ...seenIds].slice(0, cap) }
}

function parseSeen(raw: string | null): string[] {
  if (!raw) return []
  try {
    const a = JSON.parse(raw)
    return Array.isArray(a) ? (a.filter((x) => typeof x === 'string') as string[]) : []
  } catch {
    return []
  }
}

interface SubRow {
  pubkey_hex: string
  endpoint: string
  seen_ids: string | null
  prev_last_polled_at?: number
}

export interface PushTickSummary {
  push_pubkeys: number
  push_sent: number
  push_pruned: number
  push_deferred: number
}

/** I device (subscription) registrati per una pubkey. Usato dall'endpoint notify. */
export async function loadDevicesForPubkey(db: D1Database, pubkey: string, pendingIds?: string[], limit = 201): Promise<SubRow[]> {
  // `last_polled_at` is an attempt cursor, not a success timestamp. Notify
  // updates it when it claims a subscription, so a device that keeps failing
  // cannot occupy the first 200 slots forever. `last_push_at` remains the
  // successful-delivery timestamp and is the secondary ordering.
  const res = await db
    .prepare(`SELECT d.pubkey_hex, d.endpoint, d.seen_ids FROM push_subs d
      LEFT JOIN push_poll_schedule s
        ON s.pubkey_hex=d.pubkey_hex AND s.endpoint=d.endpoint
      WHERE d.pubkey_hex = ?
      AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(?) fresh WHERE NOT EXISTS(
        SELECT 1 FROM json_each(CASE WHEN json_valid(d.seen_ids) THEN d.seen_ids ELSE '[]' END) seen WHERE seen.value=fresh.value)))
      ORDER BY COALESCE(s.last_polled_at,0), COALESCE(d.last_push_at,0), d.endpoint LIMIT ?`)
    .bind(pubkey,pendingIds ? JSON.stringify(pendingIds) : null,JSON.stringify(pendingIds ?? []),Math.min(201,Math.max(1,limit)))
    .all<SubRow>()
  return res.results ?? []
}

/**
 * Invia il push (dedup su seen_ids) ai device di UNA pubkey dati gli event id
 * nuovi. Condiviso dal cron (id scoperti sui relay) e dall'endpoint notify (id
 * passati dall'inbox). Aggiorna seen_ids/last_push_at, elimina le sub morte.
 */
export async function pushToDevices(
  db: D1Database,
  vapid: VapidConfig,
  devices: SubRow[],
  ids: string[],
  now: number,
  opts: {
    ttlSec?: number
    topic?: string
    canSend?: () => boolean
    consumeSend?: () => boolean
    onDeferred?: () => void
    deadlineMs?: number
    claims?: ReadonlyMap<string, string>
    fcm?: FcmConfig | null
  } = {},
): Promise<{ sent: number; pruned: number; failed: number }> {
  let sent = 0
  let pruned = 0
  let failed = 0
  await forEachBounded(devices, DEVICE_CONCURRENCY, async dev => {
    if ((opts.canSend && !opts.canSend()) || (opts.deadlineMs!==undefined && Date.now()>=opts.deadlineMs)) {
      opts.onDeferred?.()
      failed++
      return
    }
    // Cron and event-driven notify share the same per-subscription lease. The
    // seen set is reread under that lease; a caller's old snapshot cannot erase
    // IDs delivered by another request. Conditional finalization fences expiry.
    const token=opts.claims?.get(dev.endpoint) ?? crypto.randomUUID()
    if(!opts.claims?.has(dev.endpoint)) {
      // Advance the attempt cursor even when the delivery later fails. The
      // Inbox retry then rotates through the devices instead of selecting the
      // same first batch indefinitely.
      const claim=await db.prepare('UPDATE push_poll_schedule SET last_polled_at=?,lease_until=?,lease_token=? WHERE pubkey_hex=? AND endpoint=? AND lease_until<=?')
        .bind(now,now+120,token,dev.pubkey_hex,dev.endpoint,now).run()
      if(!claim.meta.changes){failed++;return}
    }
    try {
    const current=opts.claims?.has(dev.endpoint) ? {seen_ids:dev.seen_ids} : await db.prepare(`SELECT d.seen_ids FROM push_subs d JOIN push_poll_schedule s
      ON s.pubkey_hex=d.pubkey_hex AND s.endpoint=d.endpoint
      WHERE d.pubkey_hex=? AND d.endpoint=? AND s.lease_token=? AND s.lease_until>?`)
      .bind(dev.pubkey_hex,dev.endpoint,token,now).first<{seen_ids:string|null}>()
    if(!current){failed++;return}
    const plan=planPush(ids,parseSeen(current.seen_ids))
    if(!plan.shouldPush)return
    const fcm = isFcmEndpoint(dev.endpoint)
    // FCM non configurato: il dispositivo resta registrato e si salta, senza
    // contarlo come fallito (l'inbox riproverebbe all'infinito un invio che non
    // puo' partire) e senza marcare gli id come visti.
    if (fcm && !opts.fcm) return
    if (opts.deadlineMs !== undefined && Date.now() >= opts.deadlineMs) {
      opts.onDeferred?.()
      failed++
      return
    }
    if (opts.consumeSend) {
      if (!opts.consumeSend()) { failed++; return }
    } else if (opts.canSend && !opts.canSend()) {
      opts.onDeferred?.()
      failed++
      return
    }
    let result: WebPushResult
    try {
      const timeoutMs = opts.deadlineMs === undefined ? 10_000 : Math.min(10_000, Math.max(1, opts.deadlineMs - Date.now()))
      result = fcm
        ? await sendFcmWake(dev.endpoint, opts.fcm!, now, opts.ttlSec, opts.topic, timeoutMs)
        : await sendEmptyWebPush(dev.endpoint, vapid, now, opts.ttlSec, opts.topic, timeoutMs)
    } catch {
      failed++
      return // endpoint transitorio: si riprova al giro dopo
    }
    if (result.gone) {
      const removed=await db.prepare(`DELETE FROM push_subs WHERE pubkey_hex=? AND endpoint=? AND EXISTS(
        SELECT 1 FROM push_poll_schedule WHERE pubkey_hex=? AND endpoint=? AND lease_token=?)`)
        .bind(dev.pubkey_hex,dev.endpoint,dev.pubkey_hex,dev.endpoint,token).run()
      pruned+=removed.meta.changes ?? 0
      return
    }
    // Solo un invio ANDATO A BUON FINE marca gli id come visti. Un errore non
    // definitivo (429 rate-limit, 5xx del push service) prima veniva contato come
    // `sent` e scritto in seen_ids: la notifica era persa per sempre, perché il
    // tick successivo considerava quegli id già inviati. Ora si lascia lo stato
    // invariato e il giro dopo riprova.
    if (!result.ok) { failed++; return }
    const updated=await db
      .prepare(`UPDATE push_subs SET seen_ids=?,last_push_at=? WHERE pubkey_hex=? AND endpoint=? AND EXISTS(
        SELECT 1 FROM push_poll_schedule WHERE pubkey_hex=? AND endpoint=? AND lease_token=?)`)
      .bind(JSON.stringify(plan.newSeen), now, dev.pubkey_hex, dev.endpoint,dev.pubkey_hex,dev.endpoint,token)
      .run()
    if(updated.meta.changes)sent++;else failed++
    }finally{
      if(!opts.claims?.has(dev.endpoint))await db.prepare('UPDATE push_poll_schedule SET lease_until=0,lease_token=NULL WHERE pubkey_hex=? AND endpoint=? AND lease_token=?')
        .bind(dev.pubkey_hex,dev.endpoint,token).run()
    }
  })
  return { sent, pruned, failed }
}

/** Lista autenticata inviata dal client, senza metadati verso relay di fallback. */
export function relaysForUser(declaredJson: string | null | undefined, _now: number): string[] {
  if (!declaredJson) return []
  try { return parsePushRelays(JSON.parse(declaredJson)) ?? [] } catch { return [] }
}

async function loadDeclaredRelays(db: D1Database, pubkey: string): Promise<string | null> {
  const row = await db.prepare(
    'SELECT relays_json FROM push_relay_snapshots WHERE pubkey_hex = ?',
  ).bind(pubkey).first<{ relays_json: string }>()
  return row?.relays_json ?? null
}

export async function runPushTick(
  db: D1Database,
  env: Env,
  now: number,
  opts: { maxSubrequests?: number } = {},
): Promise<PushTickSummary> {
  const vapid = getVapidConfig(env)
  if (!vapid) return { push_pubkeys: 0, push_sent: 0, push_pruned: 0, push_deferred: 0 }
  const deadline = Date.now() + TICK_BUDGET_MS
  const fcm = getFcmConfig(env)
  let subrequestsLeft = opts.maxSubrequests ?? MAX_SUBREQUESTS_PER_TICK

  const res = await db
    .prepare('SELECT s.pubkey_hex, s.endpoint, d.seen_ids, s.last_polled_at AS prev_last_polled_at FROM push_poll_schedule s JOIN push_subs d ON d.pubkey_hex=s.pubkey_hex AND d.endpoint=s.endpoint ' +
      'WHERE s.lease_until <= ? AND s.last_polled_at < ? ORDER BY s.last_polled_at, s.pubkey_hex, s.endpoint LIMIT ?')
    .bind(now, now, MAX_DEVICES_PER_TICK)
    .all<SubRow>()
  const byPubkey = new Map<string, { device: SubRow; token: string }[]>()
  // Claim the bounded batch before networking, so a slow device cannot prevent
  // progress to the rest of the queue on the next tick.
  for (const device of res.results ?? []) {
    const token = crypto.randomUUID()
    const claimed = await db.prepare(
      'UPDATE push_poll_schedule SET last_polled_at=?, lease_until=?, lease_token=? WHERE pubkey_hex=? AND endpoint=? AND lease_until<=?',
    ).bind(now, now + 120, token, device.pubkey_hex, device.endpoint, now).run()
    if (!claimed.meta.changes) continue
    const devices = byPubkey.get(device.pubkey_hex) ?? []
    devices.push({ device, token }); byPubkey.set(device.pubkey_hex, devices)
  }
  // Read all cron snapshots AFTER claiming, under the shared delivery leases.
  // One bounded query avoids adding a D1 read/release pair for every device.
  const tokens=[...byPubkey.values()].flatMap(devices=>devices.map(c=>c.token))
  const snapshotTokens=new Set<string>()
  if(tokens.length){
    const current=await db.prepare(`SELECT s.pubkey_hex,s.endpoint,d.seen_ids,s.lease_token FROM push_poll_schedule s
      JOIN push_subs d ON d.pubkey_hex=s.pubkey_hex AND d.endpoint=s.endpoint
      WHERE s.lease_token IN (SELECT value FROM json_each(?)) AND s.lease_until>?`)
      .bind(JSON.stringify(tokens),now).all<SubRow & {lease_token:string}>()
    const snapshots=new Map((current.results ?? []).map(d=>[d.lease_token,d]))
    for(const token of snapshots.keys())snapshotTokens.add(token)
    for(const devices of byPubkey.values())for(const c of devices){
      const snapshot=snapshots.get(c.token)
      if(snapshot)c.device.seen_ids=snapshot.seen_ids
    }
  }

  // Jitter: ordine delle pubkey mescolato; i relay restano quelli scelti dal client.
  // FL-61: il mescolamento serve all'UNLINKABILITY, quindi la sorgente deve essere
  // imprevedibile — `Math.random()` non lo e', e la difesa dichiarata nel commento
  // era assente nella sostanza. Vedi `lib/casuale.ts`.
  const pubkeys = mescola([...byPubkey.keys()])

  let sent = 0
  let pruned = 0
  let polled = 0
  let deferred = 0
  await forEachBounded(pubkeys, USER_CONCURRENCY, async pubkey => {
    const claimed = byPubkey.get(pubkey)!
    let deferredPrePoll = false
    try {
    if (Date.now() >= deadline) { deferredPrePoll = true; deferred += claimed.length; return }
      const deliverable=claimed.filter(c=>snapshotTokens.has(c.token))
      if(!deliverable.length)return
      // Ibrido (#22): chi ha l'inbox attivo riceve il push per via event-driven
      // (l'inbox chiama /api/push/notify) → il cron NON lo polla, così nessun `#p`
      // per lui finisce ai relay esterni. Il leak resta solo per i non-inbox.
      if ((await checkEntitlement(db, pubkey, 'inbox', now)).active) return
      // FL-85: i relay dell'utente, non i nostri default. La lettura e' una query in
      // piu' per pubkey pollata (al massimo MAX_DEVICES_PER_TICK per giro, ogni 5
      // minuti): il costo e' trascurabile rispetto al leak che toglie.
      const dichiarati = await loadDeclaredRelays(db, pubkey).catch(() => null)
      const relays = relaysForUser(dichiarati, now)
      if (relays.length === 0) return
      if (subrequestsLeft < relays.length) { deferredPrePoll = true; deferred += claimed.length; return }
      subrequestsLeft -= relays.length
      polled++
      const ids = await fetchRecentGiftWrapIds(relays, pubkey).catch(() => [])
      if (ids.length === 0) return
      const r = await pushToDevices(db, vapid, deliverable.map(c => c.device), ids, now, {
        claims: new Map(claimed.map(c=>[c.device.endpoint,c.token])),
        deadlineMs: deadline,
        fcm,
        canSend: () => Date.now() < deadline && subrequestsLeft > 0,
        consumeSend: () => {
          if (Date.now() < deadline && subrequestsLeft > 0) {
            subrequestsLeft--
            return true
          }
          deferred++
          return false
        },
        onDeferred: () => { deferred++ },
      })
      sent += r.sent
      pruned += r.pruned
    } finally {
      for (const { device, token } of claimed) {
        if (deferredPrePoll && device.prev_last_polled_at !== undefined) {
          await db.prepare(
            'UPDATE push_poll_schedule SET last_polled_at=?, lease_until=0, lease_token=NULL WHERE pubkey_hex=? AND endpoint=? AND lease_token=?',
          ).bind(device.prev_last_polled_at, pubkey, device.endpoint, token).run()
        } else {
          await db.prepare(
            'UPDATE push_poll_schedule SET lease_until=0, lease_token=NULL WHERE pubkey_hex=? AND endpoint=? AND lease_token=?',
          ).bind(pubkey, device.endpoint, token).run()
        }
      }
    }
  })

  return { push_pubkeys: polled, push_sent: sent, push_pruned: pruned, push_deferred: deferred }
}
