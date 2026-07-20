// Cron-poll del push gateway (Fase 3): per ogni pubkey registrata interroga i
// relay per i kind:1059 e, se ci sono ID nuovi (non ancora notificati a quel
// device), invia un push VUOTO. Chiamato da /api/cron. Anti-spam naturale: al più
// un push per device a giro (~1 min). Spec: design interno Fase 3 §3.3.

import type { Env } from '../db'
import { DEFAULT_FLECTOS_RELAYS } from '../relays'
import { fetchRecentGiftWrapIds } from './relayScan'
import { sendEmptyWebPush, type VapidConfig } from './webpush'

const SEEN_CAP = 50
const MAX_SUBS_PER_TICK = 200

/** Config VAPID dall'ambiente, o null se il push non è configurato. */
export function getVapidConfig(env: Env): VapidConfig | null {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return null
  return {
    publicKey: env.VAPID_PUBLIC,
    privateKey: env.VAPID_PRIVATE,
    subject: env.VAPID_SUBJECT || 'mailto:admin@flectos.com',
  }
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
}

export interface PushTickSummary {
  push_pubkeys: number
  push_sent: number
  push_pruned: number
}

export async function runPushTick(db: D1Database, env: Env, now: number): Promise<PushTickSummary> {
  const vapid = getVapidConfig(env)
  if (!vapid) return { push_pubkeys: 0, push_sent: 0, push_pruned: 0 }

  const res = await db
    .prepare('SELECT pubkey_hex, endpoint, seen_ids FROM push_subs LIMIT ?')
    .bind(MAX_SUBS_PER_TICK)
    .all<SubRow>()

  // Raggruppa i device per pubkey: un solo scan relay per pubkey.
  const byPubkey = new Map<string, SubRow[]>()
  for (const r of res.results ?? []) {
    const arr = byPubkey.get(r.pubkey_hex) ?? []
    arr.push(r)
    byPubkey.set(r.pubkey_hex, arr)
  }

  let sent = 0
  let pruned = 0
  for (const [pubkey, devices] of byPubkey) {
    const ids = await fetchRecentGiftWrapIds(DEFAULT_FLECTOS_RELAYS, pubkey).catch(() => [])
    if (ids.length === 0) continue

    for (const dev of devices) {
      const plan = planPush(ids, parseSeen(dev.seen_ids))
      if (!plan.shouldPush) continue

      let result
      try {
        result = await sendEmptyWebPush(dev.endpoint, vapid, now)
      } catch {
        continue // relay/endpoint transitorio: si riprova al giro dopo
      }
      if (result.gone) {
        await db.prepare('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?').bind(pubkey, dev.endpoint).run()
        pruned++
        continue
      }
      await db
        .prepare('UPDATE push_subs SET seen_ids = ?, last_push_at = ? WHERE pubkey_hex = ? AND endpoint = ?')
        .bind(JSON.stringify(plan.newSeen), now, pubkey, dev.endpoint)
        .run()
      sent++
    }
  }

  return { push_pubkeys: byPubkey.size, push_sent: sent, push_pruned: pruned }
}
