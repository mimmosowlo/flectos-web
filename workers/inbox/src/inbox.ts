// Durable Object "Inbox": un relay Nostr per-pubkey con storage SQLite nel DO.
// Pezzo 1: NIP-01 (EVENT/REQ/CLOSE) su WebSocket + store/query.
// Pezzo 2: NIP-42 AUTH (solo il titolare legge), policy di accettazione
// (owner-authored / kind:1059 #p==owner) e gating sull'entitlement `inbox` (D1).
// Retention e sostituzione sono persistenti; le query applicano i filtri in SQL.

import {
  verifyEvent,
  hasValidEventShape,
  isValidCreatedAt,
  matchFilters,
  authedPubkey,
  isAcceptable,
  requiresOwnerAuth,
  isReplaceable,
  isAddressable,
  CALL_SIGNAL_KIND,
  type NostrEvent,
  type Filter,
} from './nostr'
// Fonte di verità della retention: il registry dei tier (services.ts). Evita il
// drift di valori cablati, la retention dichiarata dal tier è quella applicata.
import { getTierDef } from '../../../functions/lib/pay/services'
import { buildInboxQuery } from './query'

export interface Env {
  INBOX: DurableObjectNamespace
  DB?: D1Database // entitlements (stesso D1 delle Pages Functions) per il gating
  // Push event-driven (#22): quando l'inbox memorizza un gift wrap nuovo per il
  // titolare, avvisa /api/push/notify sulle Pages (URL + secret condiviso). Se
  // assenti, nessun trigger (il push per questo utente resterebbe via cron-poll).
  PUSH_NOTIFY_URL?: string    // es. https://flectos.com/api/push/notify
  PUSH_NOTIFY_SECRET?: string
  // Push tick periodico (#22): il Cron Trigger del worker chiama questo endpoint
  // Pages che esegue SOLO runPushTick (scan relay + web push) per i non-inbox.
  // Auth col medesimo PUSH_NOTIFY_SECRET. Se assente, lo scheduled è no-op.
  PUSH_TICK_URL?: string      // es. https://flectos.com/api/push/tick
}

const ENTITLEMENT_TTL = 60 // cache del gating, secondi
const HEX64 = /^[0-9a-f]{64}$/
const PATH_HEX64 = /^\/([0-9a-fA-F]{64})$/
const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder()
const DAY = 86400
const SWEEP_MS = 6 * 3600 * 1000 // sweep retention ogni 6h
// Anti-abuso (policy "bilanciata"): cap dimensione evento, rate-limit per
// connessione, quota per-inbox (oltre → rifiuto dei gift wrap di TERZI, senza
// mai evict dei messaggi legittimi già presenti).
const MAX_EVENT_BYTES = 128 * 1024
const RATE_WINDOW_SEC = 10
const RATE_MAX = 20
const AUTH_RATE_WINDOW_SEC = 60
const AUTH_RATE_MAX = 5
const INBOX_QUOTA_BYTES = 200 * 1024 * 1024
// Budget dei gift wrap: il relay non vede mittente reale né rubrica. A spazio
// esaurito rifiuta nuovi wrap, senza cancellare automaticamente lo storico.
const GIFT_WRAP_BUDGET_BYTES = 64 * 1024 * 1024
const CLEANUP_PAGE_SIZE = 16
const MAX_PURGE_IDS = 256
// Tetto di scrittura PER-INBOX, condiviso da tutte le connessioni (F-31).
// Il rate-limit per-connessione da solo non basta: apri K connessioni e il
// limite diventa K volte piu' alto. Questo invece vive nel Durable Object, che
// e' uno solo per pubkey, quindi K non conta.
//
// 120/minuto e' larghissimo per una casella vera (chi riceve piu' di due DM al
// secondo, di continuo, non esiste).
//
// Questo tetto rallenta lo spam ma non promette disponibilità sotto flood.
// Quota + rifiuto esplicito preservano lo storico; il recupero è selettivo,
// deciso dal titolare dopo decifratura sul proprio dispositivo.
const INBOX_WRITE_WINDOW_SEC = 60
const INBOX_WRITE_MAX = 120
// Dedup #12: cache in-memory degli id già accettati → un replay dello STESSO id
// salta la verifica Schnorr (costosa) e il re-store. Bounded (anti-memory-DoS);
// alla perdita (restart DO) il DB dedup comunque via INSERT OR REPLACE.
const SEEN_IDS_CAP = 5000
// Backpressure #12: se il buffer di invio di una connessione supera questa
// soglia (client lento), smettiamo di accodargli altro invece di crescere in RAM.
const MAX_WS_BUFFER_BYTES = 4 * 1024 * 1024
// Signaling chiamate (kind 21059). Due deroghe alla policy dei gift wrap, e
// nessuna delle due e' un dettaglio:
//
// 1. RETENTION BREVISSIMA, non zero. Gli eventi 2xxxx sono ephemeral e in teoria
//    non andrebbero conservati affatto. Ma se l'inbox non li tiene, il push non
//    serve a niente: quando il device si sveglia e riapre la subscription,
//    l'offer e' gia' passata e non squilla mai nulla. Tenerla ~1 minuto e' cio'
//    che rende possibile lo squillo dopo un risveglio. Il client scarta comunque
//    gli eventi interni piu' vecchi di 60s, quindi una offer stantia non puo'
//    far squillare a vuoto.
// 2. RATE-LIMIT DEDICATO, piu' largo. Una singola chiamata produce decine di
//    25052 in pochi secondi: col RATE_MAX dei messaggi verrebbero tagliati a
//    meta' handshake e la chiamata non si aggancerebbe.
const CALL_SIGNAL_RETENTION_SEC = 75
const CALL_RATE_WINDOW_SEC = 10
const CALL_RATE_MAX = 90
// Tetto PER-INBOX ai byte di signaling chiamate conservati (audit 2026-12-05,
// W-SEC-1). Il signaling è esente da quota e tetto di scrittura dei gift wrap
// (vedi sopra), ma occupa comunque il database, e la quota dei 1059 si misura
// sulla dimensione TOTALE del database: con qualche connessione a 90 eventi da
// 128 KB ogni 10 secondi, un estraneo la saturava in pochi secondi e il
// titolare smetteva di ricevere messaggi fino allo sweep successivo (6 ore).
// Una chiamata vera produce qualche decina di KB in tutto: 4 MB sono decine
// di chiamate simultanee, e il signaling scade comunque in 75 secondi.
const CALL_SIGNAL_BUDGET_BYTES = 4 * 1024 * 1024
// Timeout della notifica al gateway push: senza, una fetch appesa teneva viva
// la richiesta del Durable Object.
const PUSH_FETCH_TIMEOUT_MS = 10_000
// Un solo push per chiamata: il call-id sta DENTRO il ciphertext, quindi qui non
// e' leggibile e non si puo' deduplicare per chiamata. Si strozza sul tempo - 
// una finestra piu' lunga della raffica di candidate di un singolo handshake.
const CALL_PUSH_THROTTLE_SEC = 25
// Al massimo un invio ogni 20 secondi; una coda persistente conserva
// l'esigenza di un invio finale e ritenta gli errori tramite alarm.
const MESSAGE_PUSH_THROTTLE_SEC = 20

/**
 * Stato per-connessione. Con l'hibernation NON puo' vivere in un campo di
 * istanza: il Durable Object viene sgomberato dalla memoria mentre la
 * WebSocket resta aperta, quindi tutto cio' che serve al messaggio successivo
 * deve stare nell'attachment della socket (`serializeAttachment`), che
 * Cloudflare conserva al posto nostro.
 *
 * `subs` e' un array e non una Map perche' l'attachment ha un tetto di 2 KB e
 * un array si misura con JSON.stringify prima di scriverlo.
 *
 * Le finestre del rate-limit stanno QUI e non in memoria per un motivo di
 * sicurezza: se si azzerassero a ogni sospensione, basterebbe aspettare che il
 * DO si addormenti per ricominciare da capo, cioe' il limite non sarebbe un
 * limite.
 */
interface Conn {
  subs: [string, Filter[]][]
  challenge: string
  authed: boolean
  evTimes: number[] // timestamp (s) degli ultimi EVENT, per il rate-limit
  callTimes: number[] // idem per il signaling chiamate: finestra separata e piu' larga
  authTimes?: number[] // timestamp (s) degli ultimi AUTH, per il rate-limit
  owner?: string // tenuto nell'attachment finché l'identità non è persistita
  selfUrl?: string
}

/** Tetto dell'attachment di una WebSocket (limite di piattaforma: 2 KB). */
const MAX_ATTACHMENT_BYTES = 2048
/** Sottoscrizioni contemporanee per connessione: tiene l'attachment nel tetto. */
const MAX_SUBS = 20

export class Inbox {
  private sql: SqlStorage
  private storage: DurableObjectStorage
  private env: Env
  private state: DurableObjectState
  private owner = ''
  /** Ultimo push di chiamata inviato (epoch s), per lo throttle. */
  private lastCallPushAt = 0
  /** Ultimo tentativo push messaggio, persistito attraverso hibernation. */
  private lastMessagePushAt = 0
  private selfUrl = '' // URL pubblico di questo relay inbox (per la verifica NIP-42)
  private seenIds = new Set<string>() // id già accettati (dedup #12, bounded)
  private entitlementCache?: { active: boolean; retentionSec: number; until: number }
  /** Contatore storico delle eviction precedenti al fix, non più incrementato. */
  private evictedThirdParty = 0
  /** Impedisce fetch concorrenti; la coda e la scadenza restano in SQLite. */
  private messagePushInFlight = false
  private nextSweepAt = 0
  private lastFullNoticeAt = 0
  private quotaRejected = false
  private schemaReady = false
  private persistedIdentity = false
  private incrementalVacuumReady = false

  private background(promise: Promise<unknown>): void {
    const safe = promise.catch(() => undefined)
    if (this.state && typeof this.state.waitUntil === 'function') {
      this.state.waitUntil(safe)
    }
  }

  constructor(state: DurableObjectState, env: Env) {
    this.env = env
    this.state = state
    this.storage = state.storage
    this.sql = state.storage.sql

    // `owner` e `selfUrl` sono persistiti solo dopo AUTH riuscita o consegna
    // valida (CF-02), per evitare stato DO permanente su random /<64-hex>.
    state.blockConcurrencyWhile(async () => {
      this.owner = (await this.storage.get<string>('owner')) ?? ''
      this.selfUrl = (await this.storage.get<string>('selfUrl')) ?? ''
      this.persistedIdentity = this.owner.length > 0
      this.evictedThirdParty = (await this.storage.get<number>('evictedThirdParty')) ?? 0
      this.lastMessagePushAt = (await this.storage.get<number>('lastMessagePushAt')) ?? 0
      this.nextSweepAt = (await this.storage.get<number>('nextSweepAt')) ?? 0
      this.quotaRejected = (await this.storage.get<boolean>('quotaRejected')) ?? false
      this.incrementalVacuumReady = (await this.storage.get<boolean>('incrementalVacuumReady')) ?? false
      // Persistito: in memoria si azzerava a ogni risveglio del Durable Object,
      // e con l'hibernation il risveglio è la norma (W-SEC-1).
      this.lastCallPushAt = (await this.storage.get<number>('lastCallPushAt')) ?? 0
    })
  }

  private ensureSchema(): void {
    if (this.schemaReady) return
    if (!this.incrementalVacuumReady) {
      try {
        const modeRow = this.sql.exec<{ auto_vacuum?: number }>('PRAGMA auto_vacuum').toArray()[0]
        this.sql.exec('PRAGMA auto_vacuum = INCREMENTAL')
        if (modeRow?.auto_vacuum === 0) {
          this.sql.exec('VACUUM')
        }
      } catch {
        /* ambiente di test o SQLite limitato */
      }
      this.incrementalVacuumReady = true
      if (this.storage && typeof this.storage.put === 'function') {
        this.background(this.storage.put('incrementalVacuumReady', true))
      }
    }
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, kind INTEGER NOT NULL,
        created_at INTEGER NOT NULL, content TEXT NOT NULL, tags TEXT NOT NULL,
        raw TEXT NOT NULL, d_tag TEXT NOT NULL DEFAULT '', expires_at INTEGER
      )`,
    )
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at)`)
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_kind ON events(pubkey, kind, d_tag)`)
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_expires ON events(expires_at)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS write_log (ts INTEGER NOT NULL)`)
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_write_log_ts ON write_log(ts)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pending_message_push (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), event_id TEXT NOT NULL,
      due_sec INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    )`)
    this.schemaReady = true
  }

  private async persistIdentityIfNeeded(): Promise<void> {
    if (this.persistedIdentity || !this.owner || !this.selfUrl) return
    await this.storage.put({ owner: this.owner, selfUrl: this.selfUrl })
    this.persistedIdentity = true
  }

  private hydrateFromConn(conn: Conn): void {
    if (!this.owner && conn.owner && HEX64.test(conn.owner)) this.owner = conn.owner
    if (!this.selfUrl && conn.selfUrl) this.selfUrl = conn.selfUrl
  }

  async fetch(request: Request): Promise<Response> {
    const reqUrl = new URL(request.url)
    if (request.method === 'POST' && reqUrl.pathname === '/internal/wipe') {
      return await this.wipeAllData()
    }
    // Il titolare del DO = il pubkey nel path (nessun segmento extra ammesso).
    const match = PATH_HEX64.exec(reqUrl.pathname)
    if (match) this.owner = match[1].toLowerCase()
    if (!this.owner) return new Response('inbox: owner non risolto', { status: 400 })
    // URL pubblico di questo relay (schema/host reali della richiesta) + path
    // per-pubkey: è quello che il client mette nel tag `relay` dell'AUTH NIP-42.
    this.selfUrl = `${reqUrl.origin}/${this.owner}`

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.state.acceptWebSocket(server)
    const conn: Conn = {
      subs: [],
      challenge: crypto.randomUUID(),
      authed: false,
      evTimes: [],
      callTimes: [],
      authTimes: [],
      owner: this.owner,
      selfUrl: this.selfUrl,
    }
    if (!this.saveConn(server, conn)) {
      // FL-59 (audit 2026-09-21): senza attachment la connessione non può
      // autenticarsi (la sfida vive lì) né essere limitata per-connessione. Prima
      // il fallimento era ignorato e la socket restava aperta in uno stato
      // degradato: si chiude subito, e il client riconnette.
      try { server.close(1011, 'attachment non scrivibile') } catch { /* già chiusa */ }
      return new Response(null, { status: 101, webSocket: client })
    }
    this.send(server, ['AUTH', conn.challenge]) // NIP-42: sfida per l'autenticazione
    return new Response(null, { status: 101, webSocket: client })
  }

  // ── Stato per-connessione, dentro l'attachment della socket ────────────────

  /** Stato della connessione, o `null` se la socket non e' nostra/e' rotta. */
  private connOf(ws: WebSocket): Conn | null {
    try {
      return (ws.deserializeAttachment() as Conn) ?? null
    } catch {
      return null
    }
  }

  private isPrioritySub(filters: Filter[]): boolean {
    return filters.some((f) => Array.isArray(f.kinds) && (f.kinds.includes(1059) || f.kinds.includes(CALL_SIGNAL_KIND)))
  }

  /**
   * Scrive lo stato nell'attachment.
   * - Di default (`allowEvictSubs = false`, usato da `onReq`): se supera il
   *   tetto di 2 KB ritorna false senza mai rimuovere le subscription esistenti,
   *   così `onReq` risponde `CLOSED filter-too-large` e `dm-inbox` resta viva.
   * - Con `allowEvictSubs = true` (aggiornamenti del rate-limit in `onEvent`):
   *   sacrifica prima le subscription non prioritarie e invia sempre un `CLOSED`
   *   esplicito per ogni subscription rimossa (mai eviction silenziosa).
   */
  private saveConn(ws: WebSocket, conn: Conn, allowEvictSubs = false): boolean {
    let c = conn
    const evictedIds: string[] = []
    if (allowEvictSubs) {
      while (TEXT_ENCODER.encode(JSON.stringify(c)).byteLength > MAX_ATTACHMENT_BYTES && c.subs.length > 0) {
        const nonPriorityIdx = c.subs.findIndex(([, filters]) => !this.isPrioritySub(filters))
        const dropIdx = nonPriorityIdx >= 0 ? nonPriorityIdx : 0
        const [droppedId] = c.subs[dropIdx]
        evictedIds.push(droppedId)
        c = { ...c, subs: [...c.subs.slice(0, dropIdx), ...c.subs.slice(dropIdx + 1)] }
      }
    }
    if (TEXT_ENCODER.encode(JSON.stringify(c)).byteLength > MAX_ATTACHMENT_BYTES) return false
    try {
      ws.serializeAttachment(c)
    } catch {
      return false
    }
    for (const droppedId of evictedIds) {
      try { this.send(ws, ['CLOSED', droppedId, 'error: connection state limit']) } catch { /* socket morta */ }
    }
    return true
  }

  // Handler dell'hibernation API. Sostituiscono gli addEventListener: il
  // runtime li chiama su un'istanza che puo' essere appena stata ricostruita.
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    // Atteso: senza `await` un errore dentro onEvent diventava una promise
    // rifiutata che nessuno guardava, e il runtime non sapeva quando il
    // messaggio era davvero finito.
    await this.onMessage(ws, message)
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean) {
    // Niente da ripulire: lo stato viveva nell'attachment e se ne va con la
    // socket. Si richiude solo il lato server, con un codice valido, 1005 e
    // 1006 non si possono rimandare indietro.
    try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000) } catch { /* gia' chiusa */ }
  }

  async webSocketError(_ws: WebSocket, _error: unknown) {
    /* niente da fare: la socket viene chiusa dal runtime */
  }

  private async onMessage(ws: WebSocket, data: string | ArrayBuffer) {
    // Misura in byte UTF-8 reali PRIMA di JSON.parse (CF-02): caratteri multibyte
    // avevano `.length` inferiore al peso effettivo sul wire/in storage.
    const byteLen = typeof data === 'string' ? TEXT_ENCODER.encode(data).byteLength : data.byteLength
    if (byteLen > MAX_EVENT_BYTES + 4096) return
    let msg: unknown
    try {
      msg = JSON.parse(typeof data === 'string' ? data : TEXT_DECODER.decode(data))
    } catch {
      return
    }
    if (!Array.isArray(msg) || typeof msg[0] !== 'string') return
    switch (msg[0]) {
      case 'EVENT':
        await this.onEvent(ws, msg[1])
        break
      case 'REQ':
        this.onReq(ws, String(msg[1]), msg.slice(2) as Filter[])
        break
      case 'CLOSE': {
        const conn = this.connOf(ws)
        if (conn) {
          const subId = String(msg[1])
          this.saveConn(ws, { ...conn, subs: conn.subs.filter(([id]) => id !== subId) })
        }
        break
      }
      case 'AUTH':
        await this.onAuth(ws, msg[1])
        break
      // Il titolare cancella una selezione esplicita di ID.
      case 'PURGE':
        this.onPurge(ws, msg[1])
        break
      // Scansione e statistiche richiedono la stessa autenticazione delle letture.
      case 'CLEANUP_SCAN':
        this.onCleanupScan(ws, msg[1])
        break
      case 'BUDGET':
        this.onBudget(ws)
        break
    }
  }

  /** Spazio logico dei wrap; non deduce l'identità dal firmatario effimero. */
  private callSignalBytes(): number {
    return this.sql.exec<{ n: number }>(
      'SELECT COALESCE(SUM(LENGTH(CAST(raw AS BLOB))), 0) AS n FROM events WHERE kind = ?', CALL_SIGNAL_KIND,
    ).one().n
  }

  private giftWrapBytes(): number {
    return this.sql.exec<{ n: number }>(
      'SELECT COALESCE(SUM(LENGTH(CAST(raw AS BLOB))), 0) AS n FROM events WHERE kind = 1059',
    ).one().n
  }

  /** Manda un NOTICE a tutte le socket del titolare collegate adesso. */
  private notifyOwner(message: string): void {
    for (const ws of this.state.getWebSockets()) {
      if (!this.connOf(ws)?.authed) continue
      try { this.send(ws, ['NOTICE', message]) } catch { /* socket morta */ }
    }
  }

  /**
   * Verbo PURGE: il titolare elimina esclusivamente gli ID indicati.
   *
   * Autenticazione: NIP-42 sulla STESSA socket (l'AUTH che serve a leggere la
   * casella). Il `owner` del Durable Object arriva dal path, e il path lo sceglie
   * il client: da solo non prova nulla, quindi il verbo pretende `conn.authed`
   * vero, cioe' una firma valida del titolare sulla sfida di questa connessione.
   *
   * Non esiste una rotta HTTP per questo: `fetch()` accetta solo l'upgrade
   * WebSocket (426 altrimenti), quindi non c'e' superficie nuova da proteggere.
   */
  private onPurge(ws: WebSocket, ids: unknown): void {
    const conn = this.connOf(ws)
    if (!conn) return
    if (!conn.authed) {
      this.send(ws, ['OK', 'purge', false, 'auth-required: autenticati con NIP-42 per svuotare la casella'])
      return
    }
    // Il client ha decifrato e classificato gli eventi. Un vecchio PURGE senza
    // selezione non deve diventare una cancellazione totale.
    if (!Array.isArray(ids) || ids.length > MAX_PURGE_IDS ||
        !ids.every(id => typeof id === 'string' && HEX64.test(id))) {
      this.send(ws, ['OK', 'purge', false, 'invalid: explicit event ids required'])
      return
    }
    this.ensureSchema()
    let eliminati = 0
    for (const id of new Set(ids as string[])) {
      const row = this.sql.exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM events WHERE id = ? AND kind = 1059', id,
      ).one()
      if (!row.n) continue
      this.sql.exec('DELETE FROM events WHERE id = ? AND kind = 1059', id)
      this.seenIds.delete(id)
      eliminati++
    }
    if (eliminati > 0) {
      this.quotaRejected = false
      this.lastFullNoticeAt = 0
      this.background(this.storage.put('quotaRejected', false))
      this.notifyOwner('inbox-space-available: selected messages removed')
      try { this.sql.exec('PRAGMA incremental_vacuum(200)') } catch { /* storage riutilizza le pagine */ }
    }
    this.send(ws, ['OK', 'purge', true, `purged: ${eliminati}`])
  }

  /** ID stabile: né timestamp NIP-59 randomizzati né rowid rinumerati da VACUUM. */
  private onCleanupScan(ws: WebSocket, cursor: unknown): void {
    if (!this.connOf(ws)?.authed) {
      this.send(ws, ['CLOSED', 'cleanup', 'auth-required: authenticate as inbox owner'])
      return
    }
    if (typeof cursor !== 'string' || (cursor !== '' && !HEX64.test(cursor))) {
      this.send(ws, ['CLOSED', 'cleanup', 'invalid: bad cursor'])
      return
    }
    this.ensureSchema()
    const rows = this.sql.exec<{ cursor: string; raw: string }>(
      'SELECT id AS cursor, raw FROM events WHERE kind = 1059 AND id > ? ORDER BY id LIMIT ?',
      cursor as string, CLEANUP_PAGE_SIZE,
    ).toArray()
    this.send(ws, ['CLEANUP_SCAN', {
      events: rows.map(row => JSON.parse(row.raw)),
      cursor: rows.length ? rows[rows.length - 1].cursor : cursor,
      done: rows.length < CLEANUP_PAGE_SIZE,
    }])
  }

  /** Statistiche solo al titolare autenticato. */
  private onBudget(ws: WebSocket): void {
    if (!this.connOf(ws)?.authed) {
      this.send(ws, ['CLOSED', 'budget', 'auth-required: authenticate as inbox owner'])
      return
    }
    this.ensureSchema()
    this.send(ws, ['BUDGET', {
      used: this.giftWrapBytes(), budget: GIFT_WRAP_BUDGET_BYTES,
      evicted: this.evictedThirdParty, full: this.quotaRejected,
    }])
  }

  private async onAuth(ws: WebSocket, event: unknown) {
    const conn = this.connOf(ws)
    if (!conn) return
    this.hydrateFromConn(conn)
    const now = Math.floor(Date.now() / 1000)
    const authTimes = (conn.authTimes ?? []).filter((t) => now - t < AUTH_RATE_WINDOW_SEC)
    if (authTimes.length >= AUTH_RATE_MAX) {
      this.saveConn(ws, { ...conn, authTimes }, true)
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'rate-limited: troppi tentativi AUTH, riprova fra poco'])
      return
    }
    authTimes.push(now)
    const pk = authedPubkey(event, conn.challenge, now, this.selfUrl)
    const ok = pk === this.owner
    this.saveConn(ws, { ...conn, authed: ok, authTimes }, true)
    if (ok) await this.persistIdentityIfNeeded()
    this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', ok, ok ? '' : 'auth-failed: challenge/pubkey non validi'])
  }

  private async onEvent(ws: WebSocket, event: unknown) {
    // 1. Tetto dimensione in byte UTF-8 reali prima di qualsiasi altro costo.
    let raw: string
    try { raw = JSON.stringify(event) } catch { return }
    if (typeof raw !== 'string') return
    const rawBytes = TEXT_ENCODER.encode(raw).byteLength
    if (rawBytes > MAX_EVENT_BYTES) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, `too-large: evento oltre ${MAX_EVENT_BYTES} byte`])
      return
    }
    // 2. Stato connessione (fail-closed) + idratazione owner/selfUrl.
    const conn = this.connOf(ws)
    if (!conn) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'error: stato della connessione illeggibile, riconnetti'])
      try { ws.close(1011, 'attachment illeggibile') } catch { /* già chiusa */ }
      return
    }
    this.hydrateFromConn(conn)
    // 3. Forma economica + policy di accettazione + finestra created_at + rate-limit
    //    PRIMA di Schnorr (CF-02): evita DoS CPU e che firme invalide sfuggano al budget.
    if (!hasValidEventShape(event)) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'invalid: firma o struttura'])
      return
    }
    if (!isAcceptable(event, this.owner)) {
      this.send(ws, ['OK', event.id, false, 'restricted: questo relay conserva solo l’inbox del titolare'])
      return
    }
    const now = Math.floor(Date.now() / 1000)
    if (!isValidCreatedAt(event, now)) {
      this.send(ws, ['OK', event.id, false, 'invalid: timestamp fuori finestra'])
      return
    }
    const isCall = event.kind === CALL_SIGNAL_KIND
    {
      const window = isCall ? CALL_RATE_WINDOW_SEC : RATE_WINDOW_SEC
      const max = isCall ? CALL_RATE_MAX : RATE_MAX
      const times = (isCall ? conn.callTimes : conn.evTimes).filter((t) => now - t < window)
      if (times.length >= max) {
        this.saveConn(ws, isCall ? { ...conn, callTimes: times } : { ...conn, evTimes: times }, true)
        this.send(ws, ['OK', event.id, false, 'rate-limited: troppi eventi, rallenta'])
        return
      }
      times.push(now)
      this.saveConn(ws, isCall ? { ...conn, callTimes: times } : { ...conn, evTimes: times }, true)
    }
    // 4. Verifica crittografica completa (id canonico + Schnorr BIP340).
    const eventId = event.id
    if (!verifyEvent(event)) {
      this.send(ws, ['OK', eventId, false, 'invalid: firma o struttura'])
      return
    }
    // 5. AUTH richiesta per eventi firmati dal titolare [SEC-21].
    if (requiresOwnerAuth(event, this.owner, conn.authed)) {
      this.send(ws, ['OK', event.id, false, 'auth-required: autenticazione NIP-42 richiesta per eventi del titolare'])
      return
    }
    // 6. Verifica entitlement prima di seenIds e prima di creare stato persistente DO.
    const ent = await this.ownerInbox(now)
    if (!ent.active) {
      this.send(ws, ['OK', event.id, false, 'restricted: inbox non attivo per questo utente'])
      return
    }
    // 7. Dedup seenIds DOPO tutti i check di autenticazione/policy/entitlement (CF-02).
    if (this.seenIds.has(event.id)) {
      this.send(ws, ['OK', event.id, true, 'duplicate: già ricevuto'])
      return
    }
    await this.persistIdentityIfNeeded()
    this.ensureSchema()
    if (!isCall) {
      const exceedsGiftWrapBudget =
        event.kind === 1059 && this.giftWrapBytes() + rawBytes > GIFT_WRAP_BUDGET_BYTES
      if (exceedsGiftWrapBudget || this.sql.databaseSize + rawBytes > INBOX_QUOTA_BYTES) {
        if (event.kind === 1059) {
          this.quotaRejected = true
          this.background(this.storage.put('quotaRejected', true))
        }
        this.send(ws, ['OK', event.id, false, 'full: inbox full; owner must selectively clear messages'])
        if (now - this.lastFullNoticeAt >= 60) {
          this.lastFullNoticeAt = now
          this.notifyOwner('inbox-full: new messages rejected; selectively clear inbox in settings')
        }
        return
      }
    }
    if (isCall) {
      this.sql.exec('DELETE FROM events WHERE kind = ? AND expires_at IS NOT NULL AND expires_at < ?', CALL_SIGNAL_KIND, now)
      if (this.callSignalBytes() + rawBytes > CALL_SIGNAL_BUDGET_BYTES) {
        this.send(ws, ['OK', event.id, false, 'rate-limited: troppo signaling di chiamata, riprova fra poco'])
        return
      }
    }
    // Anti-abuso: tetto di scrittura PER-INBOX (F-31). Il limite per-connessione
    // piu' sopra si aggira aprendo piu' connessioni, lo dice l'audit e ha
    // ragione. Questo sta nel Durable Object, che e' uno solo per pubkey.
    //
    // Stesse esclusioni della quota: non tocca il titolare (le sue self-copy) ne'
    // il signaling chiamate, che scade in poco piu' di un minuto e che rifiutare
    // renderebbe impossibile chiamare chi ha l'inbox trafficata.
    //
    // Gli eventi del titolare ne sono esenti solo se arrivano da una connessione
    // autenticata come lui: firmati sono pubblici, e chiunque poteva rigiocarne
    // la storia intera su questa inbox senza alcun tetto (revisione Gemini su
    // 4383725c). Il client vero, che fa AUTH, non cambia niente.
    if (!isCall && (event.pubkey !== this.owner || !conn.authed)) {
      this.sql.exec(`DELETE FROM write_log WHERE ts < ?`, now - INBOX_WRITE_WINDOW_SEC)
      const scritture = this.sql
        .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM write_log`)
        .one().n
      if (scritture >= INBOX_WRITE_MAX) {
        this.send(ws, ['OK', event.id, false, 'rate-limited: inbox troppo sollecitata, riprova fra poco'])
        return
      }
      this.sql.exec(`INSERT INTO write_log (ts) VALUES (?)`, now)
    }
    if (event.kind === 1059 && this.quotaRejected) {
      this.quotaRejected = false
      this.background(this.storage.put('quotaRejected', false))
    }
    const esito = this.store(event, isCall ? CALL_SIGNAL_RETENTION_SEC : ent.retentionSec, now)
    if (esito === 'superato') {
      // NIP-01: di un replaceable/addressable si tiene solo la versione più
      // recente. Una vecchia versione rigiocata (anche da un estraneo: gli
      // eventi del titolare sono pubblici) non deve affiancarsi a quella nuova.
      this.rememberId(event.id)
      this.send(ws, ['OK', event.id, true, 'duplicate: già presente o superato da una versione più recente'])
      return
    }
    if (esito != null) this.background(this.ensureAlarm())
    this.rememberId(event.id)
    this.send(ws, ['OK', event.id, true, ''])
    this.broadcast(event)
    // Push event-driven (#22): un gift wrap NUOVO per il titolare → avvisa il
    // gateway push. La dedup SQLite in store() garantisce che un replay dopo
    // hibernation non ri-invii push né rinnovi expires_at.
    if (event.kind === 1059) this.background(this.triggerPush(event.id, now))
    else if (isCall) this.triggerCallPush(event.id, now)
  }

  // Notifica best-effort al gateway push (Pages /api/push/notify) che è arrivato
  // un gift wrap nuovo per il titolare. Fire-and-forget: se fallisce, il messaggio
  // è comunque memorizzato; la coda alarm ritenta. Zero polling
  // di relay esterni → nessun leak di metadati per gli utenti inbox.
  //
  // FL-49: strozzato sul tempo con MESSAGE_PUSH_THROTTLE_SEC. Si confronta
  // l'ULTIMO invio e non un contatore a finestra fissa: cosi' la PRIMA push dopo
  // un periodo di silenzio parte subito, ed e' la piu' importante (una finestra
  // contata dall'inizio del traffico la rimanderebbe di decine di secondi).
  private async triggerPush(eventId: string, now: number): Promise<void> {
    if (!this.env.PUSH_NOTIFY_URL || !this.env.PUSH_NOTIFY_SECRET) return
    this.ensureSchema()
    this.sql.exec(
      `INSERT INTO pending_message_push(singleton, event_id, due_sec, attempts) VALUES(1, ?, ?, 0)
       ON CONFLICT(singleton) DO UPDATE SET event_id=excluded.event_id`,
      eventId, Math.max(now, this.lastMessagePushAt + MESSAGE_PUSH_THROTTLE_SEC),
    )
    await this.flushMessagePush(now)
  }

  /** Coda persistente e invio finale dopo il throttle, anche dopo hibernation. */
  private async flushMessagePush(now: number): Promise<void> {
    this.ensureSchema()
    const pending = this.sql.exec<{ event_id: string; due_sec: number; attempts: number }>(
      'SELECT event_id, due_sec, attempts FROM pending_message_push WHERE singleton=1',
    ).toArray()[0]
    if (!pending) return
    if (pending.due_sec > now || this.messagePushInFlight) {
      await this.scheduleAlarmAt(Math.max(pending.due_sec, now + 1) * 1000)
      return
    }
    this.messagePushInFlight = true
    this.lastMessagePushAt = now
    const next = now + MESSAGE_PUSH_THROTTLE_SEC * 2 ** Math.min(pending.attempts, 4)
    // Prima di qualunque await: gli eventi concorrenti rispettano lo stesso
    // intervallo, e una ricostruzione del DO conserva il retry già programmato.
    this.sql.exec('UPDATE pending_message_push SET due_sec=?, attempts=attempts+1 WHERE singleton=1', next)
    try {
      await this.scheduleAlarmAt(next * 1000)
      await this.storage.put('lastMessagePushAt', now)
      const response = await fetch(this.env.PUSH_NOTIFY_URL!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.env.PUSH_NOTIFY_SECRET}` },
        body: JSON.stringify({ pubkey: this.owner, ids: [pending.event_id] }),
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) {
        // Un nuovo evento può essere arrivato durante il fetch: non cancellarlo.
        this.sql.exec('DELETE FROM pending_message_push WHERE singleton=1 AND event_id=?', pending.event_id)
      }
    } catch { /* il retry persistente resta programmato */ }
    finally { this.messagePushInFlight = false }
  }

  /**
   * Push per una chiamata in arrivo: stesso gateway, ma TTL corto e Topic
   * separato (`call: true`). Una notifica di chiamata vecchia di dieci minuti è
   * spazzatura, mentre quella di un messaggio resta valida.
   *
   * Strozzato nel tempo perché il call-id vive dentro il ciphertext e qui non è
   * leggibile: senza questo, la raffica di candidate ICE di una sola chiamata
   * genererebbe decine di push.
   */
  private triggerCallPush(eventId: string, now: number): void {
    const url = this.env.PUSH_NOTIFY_URL
    const secret = this.env.PUSH_NOTIFY_SECRET
    if (!url || !secret) return
    if (now - this.lastCallPushAt < CALL_PUSH_THROTTLE_SEC) return
    this.lastCallPushAt = now
    this.background(this.storage.put('lastCallPushAt', now))
    this.background(fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(PUSH_FETCH_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ pubkey: this.owner, ids: [eventId], call: true }),
    }))
  }

  // Registra un id accettato nel dedup, con eviction bounded (ordine d'inserimento
  // = i più vecchi vengono rimossi per primi).
  private rememberId(id: string): void {
    this.seenIds.add(id)
    if (this.seenIds.size > SEEN_IDS_CAP) {
      const excess = this.seenIds.size - SEEN_IDS_CAP
      let i = 0
      for (const k of this.seenIds) {
        if (i++ >= excess) break
        this.seenIds.delete(k)
      }
    }
  }

  /**
   * Conserva l'evento. Replaceable/addressable → tieni solo l'ultimo (per
   * pubkey,kind[,d]) e nessuna scadenza (stato del titolare). Regolari + gift wrap
   * → scadenza = ora + retention SLA. Ritorna expires_at impostato (o null).
   */
  private store(e: NostrEvent, retentionSec: number, now: number): number | null | 'superato' {
    this.ensureSchema()
    // NIP-01: il tag `d` fa parte dell'indirizzo solo per gli addressable; un
    // replaceable si sostituisce su (pubkey, kind) anche se porta un `d`.
    const dTag = isAddressable(e.kind) ? (e.tags.find((t) => t[0] === 'd')?.[1] ?? '') : ''
    const persistent = isReplaceable(e.kind) || isAddressable(e.kind)
    // Per i replaceable si confronta su (pubkey, kind) e basta, anche contro
    // righe salvate prima con un `d` non vuoto.
    const indirizzato = isAddressable(e.kind) ? 1 : 0
    if (persistent) {
      // NIP-01: vince il created_at più alto; a parità, l'id più basso. `<=`
      // perché anche lo STESSO evento già salvato vale come superato: dopo
      // l'ibernazione `seenIds` è vuoto, e con `<` il replay veniva cancellato,
      // reinserito e ritrasmesso ai client connessi come se fosse nuovo.
      const piuRecente = this.sql.exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM events WHERE pubkey = ? AND kind = ? AND (? = 0 OR d_tag = ?)
           AND (created_at > ? OR (created_at = ? AND id <= ?))`,
        e.pubkey, e.kind, indirizzato, dTag, e.created_at, e.created_at, e.id,
      ).one().n
      if (piuRecente > 0) return 'superato'

      // NIP-01: sostituzione, elimina le versioni non più recenti dello stesso indirizzo.
      this.sql.exec(
        `DELETE FROM events WHERE pubkey = ? AND kind = ? AND (? = 0 OR d_tag = ?) AND created_at <= ?`,
        e.pubkey, e.kind, indirizzato, dTag, e.created_at,
      )
    } else {
      // CF-04b: dedup persistente su SQLite per eventi regolari/1059 anche dopo
      // hibernation (quando `seenIds` in RAM viene svuotato).
      const alreadyStored = this.sql.exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM events WHERE id = ?',
        e.id,
      ).one().n
      if (alreadyStored > 0) return 'superato'
    }
    const expires = persistent ? null : now + retentionSec
    this.sql.exec(
      `INSERT OR IGNORE INTO events (id, pubkey, kind, created_at, content, tags, raw, d_tag, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      e.id, e.pubkey, e.kind, e.created_at, e.content, JSON.stringify(e.tags), JSON.stringify(e), dTag, expires,
    )
    return expires
  }

  private onReq(ws: WebSocket, subId: string, filters: Filter[]) {
    const conn = this.connOf(ws)
    if (!conn) return
    // Leggere l'inbox richiede l'autenticazione come titolare (NIP-42).
    if (!conn.authed) {
      this.send(ws, ['CLOSED', subId, 'auth-required: autenticati come titolare dell’inbox'])
      return
    }
    // Tetto alle sottoscrizioni contemporanee: l'attachment ha 2 KB, e senza un
    // limite un client potrebbe riempirlo finche' le scritture non falliscono
    //, portandosi dietro il rate-limit, che vive nello stesso posto.
    const altre = conn.subs.filter(([id]) => id !== subId)
    if (altre.length >= MAX_SUBS) {
      this.send(ws, ['CLOSED', subId, `too-many-subscriptions: massimo ${MAX_SUBS}`])
      return
    }
    if (!this.saveConn(ws, { ...conn, subs: [...altre, [subId, filters]] })) {
      this.send(ws, ['CLOSED', subId, 'filter-too-large: filtro troppo grande'])
      return
    }
    for (const e of this.query(filters)) this.send(ws, ['EVENT', subId, e])
    this.send(ws, ['EOSE', subId])
  }

  private query(filters: Filter[]): NostrEvent[] {
    this.ensureSchema()
    const query = buildInboxQuery(filters, Math.floor(Date.now() / 1000))
    if (!query) return []
    return this.sql.exec<{ raw: string }>(query.text, ...query.bindings).toArray()
      .map(row => JSON.parse(row.raw) as NostrEvent)
  }

  private broadcast(e: NostrEvent) {
    // Le socket le tiene il runtime, non piu' una mappa in memoria: dopo una
    // sospensione quella mappa sarebbe vuota e il live non arriverebbe a
    // nessuno, senza alcun errore.
    for (const ws of this.state.getWebSockets()) {
      const conn = this.connOf(ws)
      if (!conn?.authed) continue // solo il titolare autenticato riceve il live
      for (const [subId, filters] of conn.subs) {
        if (matchFilters(filters, e)) this.send(ws, ['EVENT', subId, e])
      }
    }
  }

  /**
   * Stato dell'entitlement `inbox` del titolare (+ retention dal tier). Cache breve
   * per non martellare il D1. Mirror di evaluateEntitlement per inbox (grace 0).
   * Senza binding D1 (dev/wrangler locale) NON gate, per lo smoke test.
   */
  private async ownerInbox(now: number): Promise<{ active: boolean; retentionSec: number }> {
    if (this.entitlementCache && now < this.entitlementCache.until) {
      return { active: this.entitlementCache.active, retentionSec: this.entitlementCache.retentionSec }
    }
    let active = false
    let retentionSec = 90 * DAY
    if (this.env.DB) {
      try {
        const row = await this.env.DB.prepare(
          `SELECT status, paid_until, tier FROM entitlements WHERE pubkey_hex = ? AND service = 'inbox'`,
        ).bind(this.owner).first<{ status: string; paid_until: number | null; tier: string }>()
        active = !!row && (row.status === 'active' || row.status === 'grace') && row.paid_until != null && row.paid_until >= now
        // Retention DICHIARATA dal tier (services.ts); fallback 90gg se tier sconosciuto.
        const declared = row?.tier ? getTierDef('inbox', row.tier)?.quota?.retentionSec : undefined
        if (declared) retentionSec = declared
      } catch {
        active = false
      }
    }
    this.entitlementCache = { active, retentionSec, until: now + ENTITLEMENT_TTL }
    return { active, retentionSec }
  }

  // --- retention (alarm del DO) ---------------------------------------------
  private async scheduleAlarmAt(at: number) {
    const old = await this.storage.getAlarm()
    if (old == null || old > at) await this.storage.setAlarm(at)
  }

  private async ensureAlarm() {
    if (!this.nextSweepAt) {
      this.nextSweepAt = Date.now() + SWEEP_MS
      await this.storage.put('nextSweepAt', this.nextSweepAt)
    }
    await this.scheduleAlarmAt(this.nextSweepAt)
  }

  async alarm() {
    if (!this.persistedIdentity) return
    this.ensureSchema()
    const now = Math.floor(Date.now() / 1000)
    await this.flushMessagePush(now)
    if (Date.now() >= this.nextSweepAt) {
      this.sql.exec('DELETE FROM events WHERE expires_at IS NOT NULL AND expires_at < ?', now)
      try { this.sql.exec('PRAGMA incremental_vacuum(200)') } catch { /* pagine riutilizzate ai prossimi invii */ }
      const remaining = this.sql.exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM events WHERE expires_at IS NOT NULL',
      ).one().n
      this.nextSweepAt = remaining > 0 ? Date.now() + SWEEP_MS : 0
      await this.storage.put('nextSweepAt', this.nextSweepAt)
    }
    if (this.nextSweepAt) await this.scheduleAlarmAt(this.nextSweepAt)
  }

  private async wipeAllData(): Promise<Response> {
    this.ensureSchema()
    for (const ws of this.state.getWebSockets()) {
      try { ws.close(1000, 'inbox wiped') } catch { /* già chiusa */ }
    }
    this.sql.exec('DELETE FROM events')
    this.sql.exec('DELETE FROM write_log')
    this.sql.exec('DELETE FROM pending_message_push')
    this.seenIds.clear()
    this.owner = ''
    this.selfUrl = ''
    this.persistedIdentity = false
    this.entitlementCache = undefined
    this.lastCallPushAt = 0
    this.lastMessagePushAt = 0
    this.nextSweepAt = 0
    this.quotaRejected = false
    this.lastFullNoticeAt = 0
    this.evictedThirdParty = 0
    this.incrementalVacuumReady = false
    if (typeof this.storage.deleteAll === 'function') {
      await this.storage.deleteAll()
    }
    return new Response(JSON.stringify({ ok: true, wiped: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      // Backpressure #12: se il client non consuma (buffer oltre soglia), non
      // accodare altro, evita crescita illimitata della RAM del DO.
      const buffered = (ws as unknown as { bufferedAmount?: number }).bufferedAmount
      if (typeof buffered === 'number' && buffered > MAX_WS_BUFFER_BYTES) return
      ws.send(JSON.stringify(msg))
    } catch {
      /* ws già chiuso */
    }
  }
}
