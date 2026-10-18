// Cron-poll del push gateway (Fase 3): per ogni pubkey registrata interroga i
// relay per i kind:1059 e, se ci sono ID nuovi (non ancora notificati a quel
// device), invia un push VUOTO. Chiamato da /api/cron. Anti-spam naturale: al più
// un push per device a giro (~1 min). Spec: design interno Fase 3 §3.3.

import type { Env } from '../db'
import { parsePushRelays } from './relays'
import { fetchRecentGiftWrapIds } from './relayScan'
import { sendEmptyWebPush, type VapidConfig } from './webpush'
import { checkEntitlement } from '../pay/entitlement'
import { mescola } from '../casuale'

const SEEN_CAP = 50
// Tetto ai relay dichiarati che si interrogano per un singolo utente. Allineato a
// MAX_PUBLISHED_DM_RELAYS del client (kind:10050): oltre, la lista non e' piu'
// una dichiarazione ma un modo per far aprire connessioni a vuoto.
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

/** I device (subscription) registrati per una pubkey. Usato dall'endpoint notify. */
export async function loadDevicesForPubkey(db: D1Database, pubkey: string): Promise<SubRow[]> {
  const res = await db
    .prepare('SELECT pubkey_hex, endpoint, seen_ids FROM push_subs WHERE pubkey_hex = ?')
    .bind(pubkey)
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
  opts: { ttlSec?: number; topic?: string } = {},
): Promise<{ sent: number; pruned: number; failed: number }> {
  let sent = 0
  let pruned = 0
  let failed = 0
  for (const dev of devices) {
    const plan = planPush(ids, parseSeen(dev.seen_ids))
    if (!plan.shouldPush) continue
    let result
    try {
      result = await sendEmptyWebPush(dev.endpoint, vapid, now, opts.ttlSec, opts.topic)
    } catch {
      failed++
      continue // endpoint transitorio: si riprova al giro dopo
    }
    if (result.gone) {
      await db.prepare('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?').bind(dev.pubkey_hex, dev.endpoint).run()
      pruned++
      continue
    }
    // Solo un invio ANDATO A BUON FINE marca gli id come visti. Un errore non
    // definitivo (429 rate-limit, 5xx del push service) prima veniva contato come
    // `sent` e scritto in seen_ids: la notifica era persa per sempre, perché il
    // tick successivo considerava quegli id già inviati. Ora si lascia lo stato
    // invariato e il giro dopo riprova.
    if (!result.ok) { failed++; continue }
    await db
      .prepare('UPDATE push_subs SET seen_ids = ?, last_push_at = ? WHERE pubkey_hex = ? AND endpoint = ?')
      .bind(JSON.stringify(plan.newSeen), now, dev.pubkey_hex, dev.endpoint)
      .run()
    sent++
  }
  return { sent, pruned, failed }
}

// Rotazione + jitter (#22): mescola i relay e ne polla un sottoinsieme per tick,
// così nessun relay vede a ogni giro l'intero watched-set dei non-inbox. Riduce
// la frequenza di campionamento per-relay (mitigazione, non eliminazione: quella
// la dà il percorso inbox). Un messaggio su un relay non pollato è catturato a un
// tick successivo. Puro/deterministico su `seed` per i test.
export function rotatedRelays(relays: readonly string[], seed: number): string[] {
  const arr = [...relays]
  // Fisher-Yates con PRNG lineare seedato (jitter dell'ordine).
  let s = (seed >>> 0) || 1
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000)
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  const subset = Math.max(1, Math.ceil(arr.length / 2))
  return arr.slice(0, subset)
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

  // Jitter: ordine delle pubkey mescolato; i relay restano quelli scelti dal client.
  // FL-61: il mescolamento serve all'UNLINKABILITY, quindi la sorgente deve essere
  // imprevedibile — `Math.random()` non lo e', e la difesa dichiarata nel commento
  // era assente nella sostanza. Vedi `lib/casuale.ts`.
  const pubkeys = mescola([...byPubkey.keys()])

  let sent = 0
  let pruned = 0
  let polled = 0
  for (const pubkey of pubkeys) {
    // Ibrido (#22): chi ha l'inbox attivo riceve il push per via event-driven
    // (l'inbox chiama /api/push/notify) → il cron NON lo polla, così nessun `#p`
    // per lui finisce ai relay esterni. Il leak resta solo per i non-inbox.
    if ((await checkEntitlement(db, pubkey, 'inbox', now)).active) continue
    // FL-85: i relay dell'utente, non i nostri default. La lettura e' una query in
    // piu' per pubkey pollata (al massimo MAX_SUBS_PER_TICK per giro, ogni 5
    // minuti): il costo e' trascurabile rispetto al leak che toglie.
    const dichiarati = await loadDeclaredRelays(db, pubkey).catch(() => null)
    const relays = relaysForUser(dichiarati, now)
    if (relays.length === 0) continue
    polled++
    const ids = await fetchRecentGiftWrapIds(relays, pubkey).catch(() => [])
    if (ids.length === 0) continue
    const r = await pushToDevices(db, vapid, byPubkey.get(pubkey)!, ids, now)
    sent += r.sent
    pruned += r.pruned
  }

  return { push_pubkeys: polled, push_sent: sent, push_pruned: pruned }
}
