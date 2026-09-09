// Durable Object "Inbox": un relay Nostr per-pubkey con storage SQLite nel DO.
// Pezzo 1: NIP-01 (EVENT/REQ/CLOSE) su WebSocket + store/query.
// Pezzo 2: NIP-42 AUTH (solo il titolare legge), policy di accettazione
// (owner-authored / kind:1059 #p==owner) e gating sull'entitlement `inbox` (D1).
// TODO Pezzo 3: retention/alarm + semantica replaceable.

import { verifyEvent, matchFilters, authedPubkey, isAcceptable, isReplaceable, isAddressable, CALL_SIGNAL_KIND, type NostrEvent, type Filter } from './nostr'
// Fonte di verità della retention: il registry dei tier (services.ts). Evita il
// drift di valori cablati — la retention dichiarata dal tier è quella applicata.
import { getTierDef } from '../../../functions/lib/pay/services'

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

const MAX_LIMIT = 2000
const DEFAULT_LIMIT = 500
const ENTITLEMENT_TTL = 60 // cache del gating, secondi
const HEX64 = /^[0-9a-f]{64}$/
const DAY = 86400
const SWEEP_MS = 6 * 3600 * 1000 // sweep retention ogni 6h
// Anti-abuso (policy "bilanciata"): cap dimensione evento, rate-limit per
// connessione, quota per-inbox (oltre → rifiuto dei gift wrap di TERZI, senza
// mai evict dei messaggi legittimi già presenti).
const MAX_EVENT_BYTES = 128 * 1024
const RATE_WINDOW_SEC = 10
const RATE_MAX = 20
const INBOX_QUOTA_BYTES = 200 * 1024 * 1024
// Tetto di scrittura PER-INBOX, condiviso da tutte le connessioni (F-31).
// Il rate-limit per-connessione da solo non basta: apri K connessioni e il
// limite diventa K volte piu' alto. Questo invece vive nel Durable Object, che
// e' uno solo per pubkey — quindi K non conta.
//
// 120/minuto e' larghissimo per una casella vera (chi riceve piu' di due DM al
// secondo, di continuo, non esiste) e stretto per chi vuole riempire 200 MB:
// al tetto per-evento di 128 KB servono giorni invece di minuti, e nel
// frattempo lo sweep di retention libera spazio.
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
// Un solo push per chiamata: il call-id sta DENTRO il ciphertext, quindi qui non
// e' leggibile e non si puo' deduplicare per chiamata. Si strozza sul tempo —
// una finestra piu' lunga della raffica di candidate di un singolo handshake.
const CALL_PUSH_THROTTLE_SEC = 25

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
 * DO si addormenti per ricominciare da capo — cioe' il limite non sarebbe un
 * limite.
 */
interface Conn {
  subs: [string, Filter[]][]
  challenge: string
  authed: boolean
  evTimes: number[] // timestamp (s) degli ultimi EVENT, per il rate-limit
  callTimes: number[] // idem per il signaling chiamate: finestra separata e piu' larga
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
  private selfUrl = '' // URL pubblico di questo relay inbox (per la verifica NIP-42)
  private seenIds = new Set<string>() // id già accettati (dedup #12, bounded)
  private entitlementCache?: { active: boolean; retentionSec: number; until: number }

  constructor(state: DurableObjectState, env: Env) {
    this.env = env
    this.state = state
    this.storage = state.storage
    this.sql = state.storage.sql

    // `owner` e `selfUrl` sono nati in fetch(), ma dopo una sospensione fetch()
    // non viene piu' chiamato: i messaggi arrivano dritti a webSocketMessage su
    // un'istanza nuova. Senza questo ripristino l'owner sarebbe vuoto e la
    // verifica NIP-42 fallirebbe per tutti, in silenzio.
    //
    // blockConcurrencyWhile: nessun messaggio viene servito prima che la lettura
    // sia finita.
    state.blockConcurrencyWhile(async () => {
      this.owner = (await this.storage.get<string>('owner')) ?? ''
      this.selfUrl = (await this.storage.get<string>('selfUrl')) ?? ''
    })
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
    // Finestra scorrevole delle scritture di TERZI, per il tetto per-inbox.
    // In SQLite del DO e non in memoria: con l'hibernation l'istanza sparisce
    // fra un messaggio e l'altro, e un contatore che si azzera non e' un tetto.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS write_log (ts INTEGER NOT NULL)`)
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_write_log_ts ON write_log(ts)`)
  }

  async fetch(request: Request): Promise<Response> {
    // Il titolare del DO = il pubkey nel path (il Worker garantisce il routing).
    const reqUrl = new URL(request.url)
    const pk = reqUrl.pathname.replace(/^\/+/, '').split('/')[0].toLowerCase()
    if (HEX64.test(pk)) this.owner = pk
    if (!this.owner) return new Response('inbox: owner non risolto', { status: 400 })
    // URL pubblico di questo relay (schema/host reali della richiesta) + path
    // per-pubkey: è quello che il client mette nel tag `relay` dell'AUTH NIP-42.
    this.selfUrl = `${reqUrl.origin}/${this.owner}`
    // Persistiti: dopo una sospensione il costruttore li rilegge da qui, perche'
    // fetch() non viene piu' chiamato per i messaggi successivi.
    await this.storage.put({ owner: this.owner, selfUrl: this.selfUrl })

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    // Hibernation invece di `server.accept()`.
    //
    // Con `accept()` il Durable Object resta in memoria per TUTTA la durata
    // della connessione, e la durata viene conteggiata anche mentre non
    // succede niente. Un'inbox e' fatta per stare aperta e silenziosa per ore:
    // con qualche utente collegato il budget del piano gratuito finisce, e da
    // quel momento OGNI connessione fallisce con "Exceeded allowed duration in
    // Durable Objects free tier" finche' il contatore non si azzera.
    //
    // Con acceptWebSocket la socket resta aperta mentre il DO viene sgomberato,
    // e si paga solo quando arriva davvero un messaggio. In cambio niente piu'
    // stato in memoria: vedi Conn e l'attachment.
    this.state.acceptWebSocket(server)
    const conn: Conn = { subs: [], challenge: crypto.randomUUID(), authed: false, evTimes: [], callTimes: [] }
    this.saveConn(server, conn)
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

  /**
   * Scrive lo stato nell'attachment. Se supera il tetto di 2 KB la scrittura
   * fallirebbe e la connessione resterebbe con lo stato VECCHIO — cioe' un
   * rate-limit che non avanza. Meglio accorgersene qui: si sfoltiscono le
   * sottoscrizioni (le piu' vecchie) finche' non rientra.
   */
  private saveConn(ws: WebSocket, conn: Conn): boolean {
    let c = conn
    while (JSON.stringify(c).length > MAX_ATTACHMENT_BYTES && c.subs.length > 0) {
      c = { ...c, subs: c.subs.slice(1) }
    }
    if (JSON.stringify(c).length > MAX_ATTACHMENT_BYTES) return false
    try {
      ws.serializeAttachment(c)
      return true
    } catch {
      return false
    }
  }

  // Handler dell'hibernation API. Sostituiscono gli addEventListener: il
  // runtime li chiama su un'istanza che puo' essere appena stata ricostruita.
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    this.onMessage(ws, message)
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean) {
    // Niente da ripulire: lo stato viveva nell'attachment e se ne va con la
    // socket. Si richiude solo il lato server, con un codice valido — 1005 e
    // 1006 non si possono rimandare indietro.
    try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000) } catch { /* gia' chiusa */ }
  }

  async webSocketError(_ws: WebSocket, _error: unknown) {
    /* niente da fare: la socket viene chiusa dal runtime */
  }

  private onMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let msg: unknown
    try {
      msg = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))
    } catch {
      return
    }
    if (!Array.isArray(msg) || typeof msg[0] !== 'string') return
    switch (msg[0]) {
      case 'EVENT':
        void this.onEvent(ws, msg[1])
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
        this.onAuth(ws, msg[1])
        break
    }
  }

  private onAuth(ws: WebSocket, event: unknown) {
    const conn = this.connOf(ws)
    if (!conn) return
    const pk = authedPubkey(event, conn.challenge, Math.floor(Date.now() / 1000), this.selfUrl)
    const ok = pk === this.owner
    this.saveConn(ws, { ...conn, authed: ok })
    this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', ok, ok ? '' : 'auth-failed: challenge/pubkey non validi'])
  }

  private async onEvent(ws: WebSocket, event: unknown) {
    // Dedup #12: un id già accettato salta la verifica Schnorr e il re-store.
    // `claimedId` non è ancora fidato, ma una collisione con un id reale porta
    // solo a "già ricevuto" (idempotente): nessun rischio, solo CPU risparmiata.
    const claimedId = (event as NostrEvent)?.id
    if (typeof claimedId === 'string' && this.seenIds.has(claimedId)) {
      this.send(ws, ['OK', claimedId, true, 'duplicate: già ricevuto'])
      return
    }
    if (!verifyEvent(event)) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'invalid: firma o struttura'])
      return
    }
    if (!isAcceptable(event, this.owner)) {
      this.send(ws, ['OK', event.id, false, 'restricted: questo relay conserva solo l’inbox del titolare'])
      return
    }
    const now = Math.floor(Date.now() / 1000)
    const isCall = event.kind === CALL_SIGNAL_KIND
    // Anti-abuso: rate-limit per connessione, con finestra separata per il
    // signaling chiamate (vedi CALL_RATE_MAX: una raffica di candidate ICE
    // supererebbe il limite dei messaggi a meta' handshake).
    const conn = this.connOf(ws)
    if (conn) {
      const window = isCall ? CALL_RATE_WINDOW_SEC : RATE_WINDOW_SEC
      const max = isCall ? CALL_RATE_MAX : RATE_MAX
      const times = (isCall ? conn.callTimes : conn.evTimes).filter((t) => now - t < window)
      if (times.length >= max) {
        // Si riscrive comunque la finestra potata: e' cio' che fa scadere il
        // blocco. Senza, un client a raffica resterebbe limitato per sempre.
        this.saveConn(ws, isCall ? { ...conn, callTimes: times } : { ...conn, evTimes: times })
        this.send(ws, ['OK', event.id, false, 'rate-limited: troppi eventi, rallenta'])
        return
      }
      times.push(now)
      this.saveConn(ws, isCall ? { ...conn, callTimes: times } : { ...conn, evTimes: times })
    }
    // Anti-abuso: cap dimensione evento.
    const raw = JSON.stringify(event)
    if (raw.length > MAX_EVENT_BYTES) {
      this.send(ws, ['OK', event.id, false, `too-large: evento oltre ${MAX_EVENT_BYTES} byte`])
      return
    }
    const ent = await this.ownerInbox(now)
    if (!ent.active) {
      this.send(ws, ['OK', event.id, false, 'restricted: inbox non attivo per questo utente'])
      return
    }
    // Anti-abuso: quota per-inbox. Solo per i gift wrap di TERZI (non il titolare):
    // oltre la soglia RIFIUTA i nuovi, senza mai eliminare i messaggi già presenti.
    // Il signaling chiamate è escluso: scade in poco più di un minuto, quindi non
    // può riempire nulla, e rifiutarlo perché la casella dei MESSAGGI è piena
    // renderebbe impossibile chiamare chi ha l'inbox quasi esaurita.
    if (!isCall && event.pubkey !== this.owner && this.sql.databaseSize + raw.length > INBOX_QUOTA_BYTES) {
      this.send(ws, ['OK', event.id, false, 'full: inbox piena (quota superata)'])
      return
    }
    // Anti-abuso: tetto di scrittura PER-INBOX (F-31). Il limite per-connessione
    // piu' sopra si aggira aprendo piu' connessioni — lo dice l'audit e ha
    // ragione. Questo sta nel Durable Object, che e' uno solo per pubkey.
    //
    // Stesse esclusioni della quota: non tocca il titolare (le sue self-copy) ne'
    // il signaling chiamate, che scade in poco piu' di un minuto e che rifiutare
    // renderebbe impossibile chiamare chi ha l'inbox trafficata.
    if (!isCall && event.pubkey !== this.owner) {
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
    const expires = this.store(event, isCall ? CALL_SIGNAL_RETENTION_SEC : ent.retentionSec, now)
    if (expires != null) void this.ensureAlarm()
    this.rememberId(event.id)
    this.send(ws, ['OK', event.id, true, ''])
    this.broadcast(event)
    // Push event-driven (#22): un gift wrap NUOVO per il titolare → avvisa il
    // gateway push. La dedup a inizio onEvent (seenIds) garantisce che ci si
    // arrivi solo per eventi non già visti.
    if (event.kind === 1059) this.triggerPush(event.id)
    else if (isCall) this.triggerCallPush(event.id, now)
  }

  // Notifica best-effort al gateway push (Pages /api/push/notify) che è arrivato
  // un gift wrap nuovo per il titolare. Fire-and-forget: se fallisce, il messaggio
  // è comunque memorizzato (e il cron di riconciliazione fa da rete). Zero polling
  // di relay esterni → nessun leak di metadati per gli utenti inbox.
  private triggerPush(eventId: string): void {
    const url = this.env.PUSH_NOTIFY_URL
    const secret = this.env.PUSH_NOTIFY_SECRET
    if (!url || !secret) return
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ pubkey: this.owner, ids: [eventId] }),
    }).catch(() => { /* best-effort */ })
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
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ pubkey: this.owner, ids: [eventId], call: true }),
    }).catch(() => { /* best-effort */ })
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
  private store(e: NostrEvent, retentionSec: number, now: number): number | null {
    const dTag = e.tags.find((t) => t[0] === 'd')?.[1] ?? ''
    const persistent = isReplaceable(e.kind) || isAddressable(e.kind)
    if (persistent) {
      // NIP-01: sostituzione — elimina le versioni non più recenti dello stesso indirizzo.
      this.sql.exec(
        `DELETE FROM events WHERE pubkey = ? AND kind = ? AND d_tag = ? AND created_at <= ?`,
        e.pubkey, e.kind, dTag, e.created_at,
      )
    }
    const expires = persistent ? null : now + retentionSec
    this.sql.exec(
      `INSERT OR REPLACE INTO events (id, pubkey, kind, created_at, content, tags, raw, d_tag, expires_at)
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
    // — portandosi dietro il rate-limit, che vive nello stesso posto.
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

  // Pezzo 1/2: prende gli ultimi N e filtra in memoria. Pezzo 3 spingerà i filtri in SQL.
  private query(filters: Filter[]): NostrEvent[] {
    const limit = Math.min(MAX_LIMIT, Math.max(DEFAULT_LIMIT, ...filters.map((f) => f.limit ?? 0)))
    const now = Math.floor(Date.now() / 1000)
    // Non servire gli scaduti anche se lo sweep non è ancora passato.
    const rows = this.sql.exec<{ raw: string }>(
      `SELECT raw FROM events WHERE expires_at IS NULL OR expires_at >= ? ORDER BY created_at DESC LIMIT ?`,
      now, limit,
    ).toArray()
    const events = rows.map((r) => JSON.parse(r.raw) as NostrEvent)
    return filters.length ? events.filter((e) => matchFilters(filters, e)) : events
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
    let active = true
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
  private async ensureAlarm() {
    if ((await this.storage.getAlarm()) == null) await this.storage.setAlarm(Date.now() + SWEEP_MS)
  }

  /** Sweep periodico: elimina gli eventi scaduti; riprogramma se restano scadenze. */
  async alarm() {
    const now = Math.floor(Date.now() / 1000)
    this.sql.exec(`DELETE FROM events WHERE expires_at IS NOT NULL AND expires_at < ?`, now)
    // #20: recupera lo spazio liberato dallo sweep. Senza, databaseSize (e quindi
    // la quota per-inbox) NON scende dopo la cancellazione degli scaduti → un
    // riempimento passato terrebbe l'inbox "piena" a vita. best-effort: se il DO
    // SQLite non supporta VACUUM lo spazio si recupera comunque ai write futuri.
    // NB: una quota PER-MITTENTE non è applicabile qui — i gift wrap NIP-59 sono
    // firmati con una pubkey usa-e-getta random per wrap, quindi event.pubkey non
    // identifica il mittente. Difese: quota globale + rate-limit per-connessione.
    try { this.sql.exec('VACUUM') } catch { /* VACUUM non disponibile su questo runtime */ }
    const remaining = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE expires_at IS NOT NULL`).one().n
    if (remaining > 0) await this.storage.setAlarm(Date.now() + SWEEP_MS)
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      // Backpressure #12: se il client non consuma (buffer oltre soglia), non
      // accodare altro — evita crescita illimitata della RAM del DO.
      const buffered = (ws as unknown as { bufferedAmount?: number }).bufferedAmount
      if (typeof buffered === 'number' && buffered > MAX_WS_BUFFER_BYTES) return
      ws.send(JSON.stringify(msg))
    } catch {
      /* ws già chiuso */
    }
  }
}
