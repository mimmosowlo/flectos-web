import { SimplePool, verifyEvent } from 'nostr-tools'
import type { Event, Filter, EventTemplate, VerifiedEvent } from 'nostr-tools'
import type { AbstractRelay } from 'nostr-tools/abstract-relay'
import { useSettingsStore } from '../../store/settingsStore'
import { DEFAULT_RELAYS } from '../../store/relayStore'
import { useDeliveryTraceStore } from '../../store/deliveryTraceStore'
import { getCryptoWorker } from '../crypto/workerClient'
import type { NostrSigner } from './remoteSigner'
import { EPHEMERAL_WRAP_KIND, WRAP_BACKDATE_TOLERANCE_SEC } from '../calls/ephemeralWrap'
import { CALL_HISTORY_KIND, CALL_HISTORY_D } from '../calls/callHistory'
import { t } from '../../i18n'
import { registraLatenzaConsegna } from '../metriche/raccolta'
import { buildBlossomServerListTemplate, parseBlossomServerListEvent } from './blossomList'
import type { LoginMethod } from '../../store/authStore'
import { getSigner, isRemoteLogin } from './remoteSigner'

// Sessione 19: set fisso di "big relay" della rete Nostr.
// Usato SIA per pubblicare kind:10050 SIA per sottoscrivere kind:1059,
// in aggiunta ai relay configurati dall'utente. Serve a intercettare i
// Gift Wrap inviati da client esterni (Amethyst, ecc.) che seguono
// l'Outbox Model e pubblicano sui relay popolari del destinatario.
// relay.nostr.band rimosso: spesso irraggiungibile/con AUTH dal browser utente →
// il browser logga ripetutamente "WebSocket connection failed" (non sopprimibile da
// JS). relay.snort.social rimosso per lo stesso motivo (503 continuativo, verificato
// il 2026-08-27): era l'unica fonte del warning "ensureRelay/pre-AUTH fallito" che
// comparirebbe a ogni utente. Gli altri big-relay coprono l'intercettazione outbox
// dei gift wrap.
const DISCOVERY_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net'
]

/**
 * Sceglie i DM-relay da un kind:10050, tenendo SEMPRE l'inbox personale del
 * titolare anche oltre il cap.
 *
 * Un inbox relay ha per costruzione il path `/<pubkey del titolare>`, e chi lo usa
 * lo mette in coda al proprio 10050 (vedi publishInboxDmRelay). Con un troncamento
 * cieco bastava che il destinatario avesse `cap` relay normali perché l'inbox
 * venisse scartata proprio a lui: nessuna consegna sull'inbox, quindi nessun push
 * event-driven e nemmeno il fallback via cron, che salta di proposito gli utenti
 * con inbox. Il guasto dipendeva dal NUMERO di relay altrui, silenzioso, e
 * invisibile finché il 10050 restava corto. Stesso fix applicato sull'app Android
 * (DmRelayRepository).
 *
 * Puro ed esportato per i test.
 */
const MAX_INBOX_DM = 2

export function pickDmRelays(all: string[], pubkey: string, cap = 6): string[] {
  const suffix = `/${pubkey.toLowerCase()}`
  const isTheirInbox = (u: string) => u.toLowerCase().endsWith(suffix)
  // Al massimo DUE inbox: il 10050 lo scrive il destinatario, e uno ostile
  // poteva elencarne decine col suffisso giusto per farci aprire decine di
  // connessioni a ogni messaggio (audit 2026-12-05, W-SEC-11).
  const inbox = all.filter(isTheirInbox).slice(0, MAX_INBOX_DM)
  const others = all.filter((u) => !isTheirInbox(u))
  return [...inbox, ...others].slice(0, Math.max(cap, inbox.length))
}

const AUTH_PROATTIVO_CONTENUTO = Symbol('flectosAuthProattivoContenuto')

/**
 * nostr-tools 2.23.5, ramo `case "AUTH"` di abstract-relay: alla challenge del
 * relay chiama da sola `this.auth(this.onauth)` e, se l'AUTH fallisce, nel
 * `.catch` RILANCIA l'errore. Il rilancio crea una promise nuova che nessuno
 * aspetta: ogni relay che risponde OK false all'evento AUTH (relay.damus.io:
 * "relay needs serviceUrl to be configured before AUTH can work") produceva una
 * "Unhandled Promise Rejection". Corretto a monte in 2.25.3 (console.warn).
 *
 * Qui, finche' restiamo su 2.23.x: SOLO la chiamata proattiva (signer ===
 * relay.onauth) trasforma il rifiuto in un avviso. Le altre (riprova su
 * `auth-required` con l'onauth di subscribeMany, publish) ricevono l'errore
 * vero, come prima. Da togliere quando si aggiorna nostr-tools.
 */
export function contieniRifiutoAuthProattivo(relay: AbstractRelay): void {
  const r = relay as AbstractRelay & { [AUTH_PROATTIVO_CONTENUTO]?: true }
  if (r[AUTH_PROATTIVO_CONTENUTO]) return
  r[AUTH_PROATTIVO_CONTENUTO] = true
  const authOriginale = relay.auth.bind(relay)
  relay.auth = (signer) => {
    const p = authOriginale(signer)
    if (signer !== relay.onauth) return p
    return p.catch((err: unknown) => {
      console.warn('[NostrClient] AUTH proattivo rifiutato da', relay.url, err instanceof Error ? err.message : err)
      return ''
    })
  }
}

export class NostrClient {
  private pool: SimplePool
  private relays: string[]

  // NIP-42: true quando il login usa la chiave locale (Worker).
  // Con login remoto resta false: la firma AUTH è delegata al signer.
  private useWorkerAuth = false

  // Sessione 20 (BUG-20): signer remoto (estensione NIP-07 o bunker NIP-46) per
  // i login senza privkey locale. Necessario perché l'AUTH NIP-42 va comunque
  // eseguito, altrimenti damus/snort non servono i kind:1059.
  private remoteSigner: NostrSigner | null = null

  // S32 (gruppi grandi): groupId attivi della sessione. Servono al re-fetch
  // post-AUTH in _registerAuth per recuperare anche i kind:1060/39100/39101,
  // che, come i kind:1059, i relay NIP-42 non rimandano dopo l'autenticazione.
  private _activeGroupIds: string[] = []

  // Fix SEC-13 (rev): dedup in-memory degli event.id già visti in questa
  // sessione. Sostituisce il vecchio rate limit hard a 30 eventi/s che
  // dropava silenziosamente il burst storico di kind:1059 (con `since: 0`
  // più relay multipli, l'avvio supera di gran lunga 30/s → conversazioni
  // e messaggi mancanti). Il dedup elimina i duplicati cross-relay (cheap)
  // senza perdere eventi unici. La protezione anti-flood resta a livello
  // applicativo: `existsById` salta DB-hit prima del decrypt e la verifica
  // Schnorr scarta i Seal forgiati.
  private _seenIds = new Set<string>()
  private static readonly MAX_SEEN_IDS = 50_000

  // Coda di consegna verso l'handler decrypt. Sostituisce il vecchio token-bucket
  // che, a bucket esaurito, SCARTAVA gli eventi: sul backfill storico (burst di
  // kind:1059 >> 50/s con `since:0` su più relay) questo faceva sparire
  // conversazioni, messaggi e gruppi (stessa classe del bug del rate limit 30/s).
  // Ora gli eventi unici vengono accodati e consegnati a batch cedendo l'event
  // loop tra un batch e l'altro: il main thread resta protetto dai burst, ma
  // NESSUN evento viene perso.
  private _eventQueue: Array<{ event: Event; onEvent: (e: Event) => void }> = []
  private _draining = false
  private static readonly DRAIN_BATCH = 100

  private _enqueueEvent(event: Event, onEvent: (e: Event) => void): void {
    this._eventQueue.push({ event, onEvent })
    if (!this._draining) {
      this._draining = true
      this._drainQueue()
    }
  }

  private _drainQueue(): void {
    let n = 0
    while (this._eventQueue.length > 0 && n < NostrClient.DRAIN_BATCH) {
      const { event, onEvent } = this._eventQueue.shift()!
      onEvent(event)
      n++
    }
    if (this._eventQueue.length > 0) {
      setTimeout(() => this._drainQueue(), 0) // cede l'event loop, poi continua
    } else {
      this._draining = false
    }
  }

  private _isDuplicateLive(id: string): boolean {
    if (this._seenIds.has(id)) return true
    if (this._seenIds.size >= NostrClient.MAX_SEEN_IDS) {
      // Evict half (LRU approssimato): cancella le entry più vecchie per
      // contenere la memoria su sessioni molto lunghe.
      const toDrop = Math.floor(NostrClient.MAX_SEEN_IDS / 2)
      const it = this._seenIds.values()
      for (let i = 0; i < toDrop; i++) {
        const next = it.next()
        if (next.done) break
        this._seenIds.delete(next.value)
      }
    }
    this._seenIds.add(id)
    return false
  }

  // Pool separato per fetchProfile: non condivide le connectionPromise di
  // subscribeToMessages (avviate senza timeout interno), quindi il timeout
  // maxWaitForConnection=3s di SimplePool si applica correttamente.
  private readonly profilePool = new SimplePool()

  constructor(relays: string[]) {
    this.pool = new SimplePool()
    this.relays = relays
  }

  // Stato di connessione REALE dei relay nel pool (WebSocket viva della
  // subscription persistente), non una sonda separata. url → true se connesso.
  // Un relay non ancora contattato dal pool non compare nella mappa.
  getConnectionStatus(): Map<string, boolean> {
    return this.pool.listConnectionStatus()
  }

  /**
   * Relay da cui un evento è ARRIVATO. SimplePool mantiene `seenOn` per conto suo,
   * quindi si legge al momento invece di registrarlo alla ricezione: il filtro
   * anti-duplicati scarta gli arrivi successivi allo stesso evento, e registrando
   * si perderebbero proprio i relay che l'hanno consegnato per secondi.
   */
  getSeenOn(eventId: string): string[] {
    const set = this.pool.seenOn.get(eventId)
    return set ? [...set].map((r) => r.url) : []
  }

  // Abilita AUTH NIP-42 con chiave locale (Worker).
  // Chiamare PRIMA di subscribeToMessages().
  setWorkerAuth() {
    this.useWorkerAuth = true
    this.remoteSigner = null
  }

  // Sessione 20 (BUG-20): attiva l'AUTH NIP-42 via signer remoto (estensione
  // NIP-07 o bunker NIP-46). Con questi login non esiste una privkey in chiaro:
  // setKeys() non è chiamabile, quindi senza questo _registerAuth verrebbe
  // saltato e i relay con AUTH (damus, snort) non consegnerebbero i kind:1059
  // → EOSE ricevuto, zero eventi. Chiamare PRIMA di subscribeToMessages()
  // quando il login è remoto (nip07 | nip46).
  enableRemoteAuth(signer: NostrSigner) {
    this.remoteSigner = signer
  }

  // True se è disponibile un qualsiasi metodo per firmare l'AUTH NIP-42.
  private _canAuth(): boolean {
    return this.useWorkerAuth || this.remoteSigner !== null
  }

  // Sessione 19: unione tra relay utente e DISCOVERY_RELAYS, deduplicata.
  private _allRelays(): string[] {
    return [...new Set([...this.relays, ...DISCOVERY_RELAYS])]
  }

  // ensureRelay con timeout: senza, Promise.all si blocca indefinitamente se un
  // relay è irraggiungibile (black-hole TCP). Con 15s ogni relay fallisce in
  // fretta e la subscription si apre comunque sugli altri. ensureRelay riusa la
  // connessione esistente: non apre doppioni con un subscribeMany successivo.
  private _ensureRelayWithTimeout(url: string): Promise<AbstractRelay> {
    return Promise.race([
      this.pool.ensureRelay(url),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`ensureRelay timeout: ${url}`)), 15_000)
      )
    ])
  }

  // Sessione 20 (BUG-20): firma l'evento AUTH (kind:22242).
  // - login a chiave importata → finalizeEvent con la privkey in RAM
  // - login NIP-07 → window.nostr.signEvent (la chiave non lascia mai
  //   l'estensione, coerente con la policy di 🔐 Sicurezza & Privacy)
  private async _signAuthEvent(evt: EventTemplate): Promise<Event> {
    if (this.useWorkerAuth) {
      return getCryptoWorker().signEvent(evt)
    }
    if (this.remoteSigner) {
      // Timeout difensivo: con un signer remoto (NIP-46) la firma è un round-trip
      // al bunker. Se non risponde (es. approvazione mai concessa), senza limite
      // l'handshake AUTH del relay resterebbe appeso per sempre. 20s è ampio per
      // una firma già pre-autorizzata via connect-with-perms.
      const signer = this.remoteSigner
      return await Promise.race([
        signer.signEvent(evt),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout firma AUTH dal signer remoto')), 20000)
        ),
      ])
    }
    throw new Error(t('nostr.error.noAuthSigner'))
  }

  // Signer NIP-42 da passare a subscribeMany come `onauth`. A differenza del
  // proactive auth (relay.onauth in _registerAuth), questo è il percorso
  // DETERMINISTICO di nostr-tools: se una REQ viene chiusa con `auth-required`,
  // SimplePool chiama questo signer e RI-SOTTOSCRIVE da solo (pool.js subscribeMany,
  // ramo "auth-required: "). Così non dipendiamo più dal timing del proactive auth
  // e possiamo aprire la REQ subito senza pre-connect bloccante (niente AUTH race).
  // La url del relay è nel tag ["relay", …] dell'evento kind:22242 (NIP-42).
  private _onauthSigner = async (evt: EventTemplate): Promise<VerifiedEvent> => {
    return await this._signAuthEvent(evt) as VerifiedEvent
  }

  // Registra l'handler NIP-42 su un relay GIÀ connesso.
  // Dopo l'AUTH, ri-fetcha gli storici su quel relay perché il relay
  // non li rimanda automaticamente dopo l'autenticazione.
  private _registerAuth(relay: AbstractRelay, pubkey: string, onEvent: (event: Event) => void, since: number) {
    if (!this._canAuth()) return
    const filter: Filter = { kinds: [1059], since, '#p': [pubkey] }

    contieniRifiutoAuthProattivo(relay)
    // nostr-tools 2.23.5: relay.onauth è il signer NIP-42 (EventTemplate → VerifiedEvent).
    // Sostituisce relay._onauth + relay.auth() di 2.10.x.
    relay.onauth = async (evt: EventTemplate): Promise<VerifiedEvent> => {
      const signed = await this._signAuthEvent(evt) as VerifiedEvent

      // onauth ritorna il signed event prima che il relay completi l'handshake AUTH:
      // il querySync va schedulato dopo per trovare il relay già autenticato.
      setTimeout(async () => {
        // S32: oltre ai kind:1059 (filter), rifetcha anche gli eventi di gruppo
        // Tipo B se ci sono groupId attivi. Senza questo, i kind:1060 storici su
        // relay NIP-42 non venivano mai recuperati dopo l'AUTH (i relay non li
        // rimandano), lasciando i gruppi grandi vuoti anche ad autenticazione ok.
        const filters: Filter[] = [filter]
        if (this._activeGroupIds.length > 0) {
          filters.push({ kinds: [1060, 39100, 39101], since, '#g': this._activeGroupIds })
        }
        try {
          const results = await Promise.all(
            filters.map((f) => this.pool.querySync([relay.url], f))
          )
          const events = results.flat()
          console.debug('[NostrClient] re-fetch post-AUTH:', events.length, 'eventi da', relay.url)
          events.forEach((ev) => {
            if (this._isDuplicateLive(ev.id)) return
            onEvent(ev)
          })
        } catch (e) {
          console.warn('[NostrClient] re-fetch post-AUTH fallito', relay.url, e)
        }
      }, 500)
      return signed
    }
  }

  // S31: async perché attende ensureRelay + registrazione _onauth su tutti i
  // relay prima di aprire la REQ (vedi commento sul fix timing AUTH sotto).
  // since: timestamp da cui recuperare gli eventi. Passato da ChatLayout in base
  // all'ultimo messaggio noto in IndexedDB, evita di scaricare eventi già salvati
  // e permette di recuperare tutta la storia al primo avvio (o dopo un clear DB).
  async subscribeToMessages(pubkey: string, onEvent: (event: Event) => void, since: number) {
    const filter = {
      kinds: [1059],
      since,
      '#p': [pubkey]
    } as Filter

    const subRelays = this._allRelays()
    console.debug('[NostrClient] subscribeToMessages, pubkey:', pubkey.slice(0, 8), ', since:', new Date(since * 1000).toISOString(), ', relay:', subRelays)

    // AUTH NIP-42, doppia rete, niente race:
    //
    // 1) `onauth` passato a subscribeMany (sotto) è il percorso DETERMINISTICO:
    //    se un relay chiude la REQ con `auth-required`, nostr-tools autentica e
    //    ri-sottoscrive da solo. Non dipende dal timing → la REQ può partire subito.
    //
    // 2) `_registerAuth` (proactive auth + re-fetch post-AUTH degli storici 1059/1060)
    //    resta come ottimizzazione, ma ora NON bloccante: lo registriamo man mano
    //    che i relay si connettono, senza aspettarli. Prima c'era un `await
    //    Promise.all(...)` su tutti i relay che, per via di un relay lento (timeout
    //    15s), ritardava la REQ su tutti, è la latenza che volevamo togliere.
    if (this._canAuth()) {
      subRelays.forEach((url) => {
        this._ensureRelayWithTimeout(url)
          .then((relay) => this._registerAuth(relay, pubkey, onEvent, since))
          .catch((e) => {
            // I DISCOVERY_RELAYS sono best-effort (intercettano gift wrap da client
            // esterni via outbox): un loro fallimento pre-AUTH è atteso e non
            // azionabile → debug. Per i relay configurati dall'utente resta warn.
            if (this.relays.includes(url)) {
              console.warn('[NostrClient] ensureRelay/pre-AUTH fallito per', url, e)
            } else {
              console.debug('[NostrClient] discovery relay non raggiunto (best-effort):', url)
            }
          })
      })
    } else {
      console.warn('[NostrClient] nessun metodo AUTH attivo, i relay NIP-42 non serviranno kind:1059')
    }

    const sub = this.pool.subscribeMany(
      subRelays,
      filter,
      {
        onauth: this._canAuth() ? this._onauthSigner : undefined,
        onevent: (event) => {
          // PRIMA del filtro duplicati: è proprio il secondo arrivo dello stesso
          // evento a rivelare un relay in più che l'ha consegnato. Scartandolo
          // qui sopra, la traccia resterebbe ferma al primo relay.
          useDeliveryTraceStore.getState().recordSeen(event.id, this.getSeenOn(event.id))
          if (this._isDuplicateLive(event.id)) {
            // Stesso evento già consegnato in questa sessione (da un altro
            // relay) → niente di nuovo, ma non è una perdita.
            return
          }
          console.debug('[NostrClient] evento ricevuto, id:', event.id.slice(0, 8), 'kind:', event.kind)
          this._enqueueEvent(event, onEvent)
        },
        oneose: () => {
          console.debug('[NostrClient] EOSE, fine eventi storici, in ascolto live')
        }
      }
    )

    return sub
  }

  async publish(event: Event, relays?: string[]): Promise<void> {
    const target = relays ?? this.relays
    const results = this.pool.publish(target, event)

    // Traccia di consegna: `results` ha un elemento per relay, NELLO STESSO ORDINE
    // di `target`, quindi l'indice basta ad attribuire l'esito. Registrarlo è
    // l'unico modo per sapere dopo se un relay ha rifiutato, altrimenti un
    // messaggio "inviato" e uno rifiutato in silenzio sono indistinguibili.
    Promise.allSettled(results).then((outcomes) => {
      useDeliveryTraceStore.getState().recordSent(
        event.id,
        outcomes.map((o, i) => ({
          relay: target[i],
          ok: o.status === 'fulfilled',
          reason: o.status === 'rejected' ? String(o.reason).slice(0, 160) : undefined,
        })),
      )
    })

    // C (multi-relay, primo che vince): risolve appena UN relay accetta, così
    // l'invio è percepito immediato anche se un relay è lento/irraggiungibile.
    // Gli altri publish proseguono da soli = ridondanza/backup automatica.
    // Promise.any rigetta solo se TUTTI i relay falliscono.
    // L'allSettled in background consuma anche i rifiuti tardivi (niente
    // unhandled rejection) e logga l'esito completo a fini diagnostici.
    Promise.allSettled(results).then(outcomes => {
      const ok = outcomes.filter(o => o.status === 'fulfilled').length
      const fails = outcomes
        .filter((o): o is PromiseRejectedResult => o.status === 'rejected')
        .map(o => String(o.reason))
      console.debug(
        `[NostrClient] publish kind:${event.kind} - ${ok}/${outcomes.length} relay ok`,
        fails.length ? { rifiuti: fails } : ''
      )
    })

    try {
      await Promise.any(results)
    } catch (e) {
      const errors = e instanceof AggregateError ? e.errors.map(String).join(' | ') : String(e)
      throw new Error(t('nostr.error.publishFailed', { errors }))
    }
  }

  // Relay dedicati al fetch kind:0: aggregano profili da tutta la rete e rispondono
  // in < 1s, evitando la race con le connectionPromise pendenti di subscribeToMessages.
  // Il set è RIDONDANTE di proposito: se un aggregatore va giù (purplepag.es
  // irraggiungibile il 2026-08-27, TLS handshake che HANG) i profili "only-on-quel-
  // relay" cadrebbero su npub per tutta la durata dell'outage. Con più relay
  // eterogenei un singolo outage degrada, non azzera.
  // - purplepag.es: aggregatore specializzato in kind:0 (copre profili che i
  //   big-relay generici non hanno). Tenuto anche se instabile: quando risponde
  //   è quello con la copertura più ampia.
  // - relay.primal.net, relay.damus.io: big-relay con buona copertura generica.
  // - nos.lol, nostr.mom: aggiunti il 2026-08-28 quando purplepag.es era giù.
  //   Entrambi verificati NON solo su NIP-11 ma sull'upgrade WebSocket + una REQ
  //   reale kind:0 (servivano i profili di prova). nostr.mom ha operatore
  //   indipendente da damus/primal: un outage per-operatore non abbatte più slot.
  // relay.nostr.band rimosso in passato: falliva dal browser utente (WS error).
  // CRITERI per aggiungerne/toglierne: NIP-11 < 2s E l'upgrade WebSocket regge E
  // serve davvero kind:0 (relay a pagamento/restricted-writes NON aggregano i
  // profili di chi non è abbonato, es. nostr.wine, scartato: HTTP 200 ma 403
  // sull'upgrade). Una sola delle tre non basta: snort.social fu tolto per 503
  // sull'upgrade nonostante NIP-11 ok. Da riverificare periodicamente dal browser
  // reale (i relay cambiano policy/uptime senza preavviso).
  private static readonly PROFILE_RELAYS = [
    'wss://purplepag.es',
    'wss://relay.primal.net',
    'wss://relay.damus.io',
    'wss://nos.lol',
    'wss://nostr.mom',
  ]

  // Limite alla fusione PROFILE_RELAYS + NIP-65 user relays: oltre questo
  // numero il fan-out costa più di quanto rende (connessioni nuove × timeout).
  private static readonly MAX_PROFILE_FANOUT = 8

  // Cache NIP-65 (kind:10002) in-memory. Solo "read" relay: sono quelli su
  // cui il pubkey si aspetta di ricevere eventi, quindi anche dove pubblica
  // il proprio kind:0 (la maggior parte dei client lo pubblica su tutti i
  // propri relay). TTL 24h: kind:10002 cambia raramente.
  private static readonly NIP65_TTL_MS = 24 * 60 * 60 * 1000
  // Quanto vale un esito VUOTO della discovery DM-relay. Corto di proposito: un
  // elenco vuoto è quasi sempre un timeout, non un dato. Vedi cachedDmRelays.
  private static readonly NIP65_EMPTY_TTL_MS = 60 * 1000
  // Budget della discovery dei DM-relay. Generoso rispetto ai 2s di prima: non
  // blocca l'invio (il messaggio parte comunque sui propri relay), e tagliare
  // corto significa perdere l'inbox del destinatario, cioè le sue notifiche.
  private static readonly DM_DISCOVERY_MS = 6_000
  private readonly nip65Cache = new Map<string, { relays: string[], fetchedAt: number }>()
  private readonly blossomListCache = new Map<string, { servers: string[], fetchedAt: number }>()

  // Set di relay aperti dal profilePool, serve per chiuderli tutti in close()
  // (PROFILE_RELAYS fissi + NIP-65 dinamici).
  private readonly profileRelaysOpened = new Set<string>(NostrClient.PROFILE_RELAYS)

  private async fetchUserReadRelays(pubkey: string): Promise<string[]> {
    const cached = this.nip65Cache.get(pubkey)
    if (cached && Date.now() - cached.fetchedAt < NostrClient.NIP65_TTL_MS) {
      return cached.relays
    }
    const event = await Promise.race([
      this.profilePool.get(NostrClient.PROFILE_RELAYS, { kinds: [10002], authors: [pubkey] }),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 2_000))
    ])
    const relays: string[] = []
    if (event) {
      for (const tag of event.tags) {
        if (tag[0] !== 'r' || typeof tag[1] !== 'string') continue
        // tag = ['r', url] (entrambi read/write) oppure ['r', url, 'read'|'write']
        const marker = tag[2]
        if (marker && marker !== 'read') continue
        try {
          const url = new URL(tag[1])
          if (url.protocol === 'wss:' && url.hostname.length > 0) relays.push(tag[1])
        } catch { /* URL malformati ignorati */ }
        if (relays.length >= 6) break
      }
    }
    this.nip65Cache.set(pubkey, { relays, fetchedAt: Date.now() })
    return relays
  }

  // Esito a tre stati per distinguere i due "fallimenti" che prima collassavano
  // entrambi in null: 'no-profile' = i relay hanno risposto ma non c'è un kind:0
  // (TTL normale, non martellare); 'timeout' = nessuna risposta entro 5s (relay
  // lenti/transitorio → TTL corto + retry lato chiamante).
  async fetchProfile(pubkey: string): Promise<Event | 'no-profile' | 'timeout'> {
    // Step 1: scopri i relay "read" del pubkey via NIP-65 (kind:10002).
    // #11: SOLO se la discovery è attiva (opt-in). Di default restiamo sui
    // PROFILE_RELAYS noti: un pubkey ostile non può indurci a contattare un
    // relay che controlla (IP leak zero-click all'apertura della sua chat).
    const userReadRelays = useSettingsStore.getState().relayDiscovery
      ? await this.fetchUserReadRelays(pubkey).catch(() => [])
      : []

    // Step 2: fonde con PROFILE_RELAYS, dedup, cap al fan-out massimo.
    const merged = [...new Set([...NostrClient.PROFILE_RELAYS, ...userReadRelays])]
      .slice(0, NostrClient.MAX_PROFILE_FANOUT)
    for (const url of merged) this.profileRelaysOpened.add(url)

    const result = await Promise.race([
      this.profilePool.get(merged, { kinds: [0], authors: [pubkey] }), // Event | null (null = EOSE senza evento)
      new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 5_000))
    ])
    if (result === 'timeout') return 'timeout'
    return result ?? 'no-profile'
  }

  // Cache dei DM-relay (kind:10050) per destinatario, stesso schema del nip65Cache.
  private readonly dmRelayCache = new Map<string, { relays: string[], fetchedAt: number }>()

  // Scopre i DM-relay (kind:10050 NIP-17) di un pubkey via profilePool (no AUTH).
  // Ritorna [] se assenti/timeout. Cache 24h. I relay scoperti vengono registrati
  // in profileRelaysOpened così close() li chiude.
  /**
   * DM-relay in cache, o null se assenti o scaduti.
   *
   * Un esito VUOTO vale pochissimo: significa quasi sempre che la discovery è
   * andata in timeout (2s, facilissimi mentre il pool si sta ancora connettendo),
   * non che l'utente non abbia DM-relay. Trattandolo come un risultato valido per
   * 24 ore, un singolo istante sfortunato faceva saltare l'inbox del destinatario
   * a OGNI invio successivo, e quindi il push, per un giorno intero.
   */
  private cachedDmRelays(pubkey: string): string[] | null {
    const cached = this.dmRelayCache.get(pubkey)
    if (!cached) return null
    const ttl = cached.relays.length ? NostrClient.NIP65_TTL_MS : NostrClient.NIP65_EMPTY_TTL_MS
    return Date.now() - cached.fetchedAt < ttl ? cached.relays : null
  }

  async fetchDmRelays(pubkey: string): Promise<string[]> {
    const cached = this.cachedDmRelays(pubkey)
    if (cached) return cached
    // #11: fan-out sui relay del target solo con discovery attiva (vedi fetchProfile).
    const userReadRelays = useSettingsStore.getState().relayDiscovery
      ? await this.fetchUserReadRelays(pubkey).catch(() => [])
      : []
    const searchRelays = [...new Set([...NostrClient.PROFILE_RELAYS, ...userReadRelays])]
      .slice(0, NostrClient.MAX_PROFILE_FANOUT)
    const filter = { kinds: [10050], authors: [pubkey] }
    // Si interrogano IN PARALLELO i propri relay (connessioni del pool principale
    // già aperte: rispondono subito) e i relay di profilo (che invece richiedono un
    // handshake nuovo, e su una rete lenta non stanno dentro pochi secondi). Il
    // kind:10050 sta di norma su entrambi, quindi vince chi risponde per primo.
    //
    // Non è un Promise.race secco: `get` risolve con null a EOSE senza eventi, e un
    // null veloce batterebbe un evento lento. Qui l'assenza viene trasformata in
    // rigetto, così Promise.any aspetta il primo risultato VERO.
    const firstEvent = async (p: Promise<Event | null>): Promise<Event> => {
      const e = await p
      if (!e) throw new Error(t('nostr.error.noDmRelayList'))
      return e
    }
    const event = await Promise.race([
      Promise.any([
        firstEvent(this.pool.get(this.relays, filter)),
        firstEvent(this.profilePool.get(searchRelays, filter)),
      ]).catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), NostrClient.DM_DISCOVERY_MS))
    ])
    const all: string[] = []
    if (event) {
      for (const tag of event.tags) {
        if (tag[0] !== 'relay' || typeof tag[1] !== 'string') continue
        try {
          const url = new URL(tag[1])
          if (url.protocol === 'wss:' && url.hostname.length > 0) all.push(tag[1])
        } catch { /* URL malformati ignorati */ }
      }
    }
    const relays = pickDmRelays(all, pubkey)
    for (const url of relays) this.profileRelaysOpened.add(url)
    this.dmRelayCache.set(pubkey, { relays, fetchedAt: Date.now() })
    return relays
  }

  // Invia i due gift wrap di un DM riducendo la correlazione mittente↔destinatario
  // (#1). toRecipient → DM-relay del destinatario ∪ i propri (unione: consegna sempre
  // garantita dai propri relay anche se i 10050 sono assenti/irraggiungibili);
  // toSelf → SOLO i propri relay, così i DM-relay esclusivi del destinatario non
  // vedono la self-copy. Routing basato SOLO sulla cache (nessun fetch bloccante →
  // nessuna latenza in invio); la cache si popola in background per il prossimo invio.
  // Fallback: senza DM-relay noti, entrambi ai propri relay (comportamento pre-#1).
  async publishDmPair(toRecipient: Event, toSelf: Event, recipientPubkey: string): Promise<void> {
    // Self-DM ("Messaggi salvati"): toRecipient e toSelf coincidono, quindi un solo
    // publish sui propri relay + la propria inbox (dmRelayExtras) per la sync multi-device.
    if (toRecipient.id === toSelf.id) {
      const ownTargets = [...new Set([...this.relays, ...useSettingsStore.getState().dmRelayExtras])]
      const t0 = performance.now()
      await this.publish(toSelf, ownTargets)
      registraLatenzaConsegna(performance.now() - t0)
      return
    }
    // Rispetta la scadenza: leggendo la Map direttamente si usava anche una voce
    // vecchia di giorni, e non c'era modo di uscirne.
    const cached = this.cachedDmRelays(recipientPubkey) ?? []
    const recipientTargets = cached.length ? [...new Set([...cached, ...this.relays])] : this.relays
    // Cache MISS (primo invio verso questo destinatario in questa sessione): il
    // routing sopra userebbe solo i propri relay e il gift wrap non arriverebbe MAI
    // ai DM-relay esclusivi del destinatario, tipicamente il suo inbox. Con l'inbox
    // ciò significa nessun push event-driven, e nemmeno il fallback via cron (che
    // salta di proposito chi ha l'inbox): notifica persa del tutto.
    // Restiamo non bloccanti sull'invio principale, ma appena i 10050 sono noti
    // ripubblichiamo SOLO sui relay nuovi (la consegna è idempotente per event id).
    const trace = useDeliveryTraceStore.getState()
    if (cached.length) trace.recordDiscovery(toRecipient.id, cached, 'cache')
    const followUp = cached.length
      ? null
      : this.fetchDmRelays(recipientPubkey)
          .then((relays) => {
            // Registrato SEMPRE, anche vuoto: "non ho pubblicato sull'inbox" e "non
            // sapevo che esistesse" sono due guasti diversi, e senza questo dato il
            // pannello non li distingue.
            trace.recordDiscovery(toRecipient.id, relays, relays.length ? 'discovery' : t('nostr.delivery.noDmRelay'))
            const extra = relays.filter((r) => !recipientTargets.includes(r))
            return extra.length ? this.publish(toRecipient, extra) : undefined
          })
          .catch((e) => {
            trace.recordDiscovery(toRecipient.id, [], t('nostr.delivery.discoveryFailed', { reason: String(e).slice(0, 80) }))
          })
    // §5, metrica 1: quanto ci mette il DM ad arrivare ai relay. Il publish verso
    // il destinatario include il suo inbox, e il Durable Object risponde DOPO aver
    // messo l'evento in tabella: quindi questo tempo approssima «wrap pubblicato →
    // evento nel DO». È una misura locale, in memoria, e non esce dal dispositivo.
    // Il `t0` sta qui e non più in alto di proposito: la cache dei DM-relay e il
    // follow-up non fanno parte del tempo di consegna.
    const t0 = performance.now()
    await Promise.all([
      this.publish(toRecipient, recipientTargets),
      this.publish(toSelf, this.relays),
    ])
    registraLatenzaConsegna(performance.now() - t0)
    // Atteso dopo i publish principali: non ritarda la comparsa del messaggio, ma
    // garantisce che la ripubblicazione avvenga prima che il chiamante concluda.
    if (followUp) await followUp
    // In chat il messaggio è salvato con l'id di `toSelf`, ma quello che conta per la
    // consegna è `toRecipient`: è lui a viaggiare verso i relay del destinatario e la
    // sua inbox. Senza questo alias il pannello mostrerebbe i relay della copia per
    // sé, cioè proprio l'informazione che non serve.
    useDeliveryTraceStore.getState().alias({ displayed: toSelf.id, published: toRecipient.id })
  }

  /**
   * Fetches a user's BUD-03 (`kind:10063`) Blossom server list with signature verification.
   * Cached with `NIP65_TTL_MS` (or short `NIP65_EMPTY_TTL_MS` when empty/unavailable).
   */
  async fetchBlossomServers(pubkey: string): Promise<string[]> {
    const cleanPk = pubkey.trim().toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(cleanPk)) return []
    const cached = this.blossomListCache.get(cleanPk)
    if (cached) {
      const ttl = cached.servers.length ? NostrClient.NIP65_TTL_MS : NostrClient.NIP65_EMPTY_TTL_MS
      if (Date.now() - cached.fetchedAt < ttl) return cached.servers
    }
    const filter = { kinds: [10063], authors: [cleanPk] }
    const firstValid = async (p: Promise<Event | null>): Promise<Event> => {
      const e = await p
      if (!e || e.kind !== 10063 || !verifyEvent(e)) {
        throw new Error('no valid kind:10063')
      }
      return e
    }
    const event = await Promise.race([
      Promise.any([
        firstValid(this.pool.get(this.relays, filter)),
        firstValid(this.profilePool.get(NostrClient.PROFILE_RELAYS, filter)),
      ]).catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 2_000)),
    ])
    const servers = event ? parseBlossomServerListEvent(event) : []
    this.blossomListCache.set(cleanPk, { servers, fetchedAt: Date.now() })
    return servers
  }

  /**
   * Signs and publishes the user's BUD-03 (`kind:10063`) Blossom server list
   * to both user relays and discovery relays (public metadata).
   */
  async publishBlossomServerList(servers: string[], loginMethod: LoginMethod): Promise<number> {
    const template = buildBlossomServerListTemplate(servers)
    const event = isRemoteLogin(loginMethod)
      ? await getSigner(loginMethod).signEvent(template)
      : await getCryptoWorker().signEvent(template)
    const targets = [...new Set([...this._allRelays(), ...DISCOVERY_RELAYS])]
    const outcomes = await Promise.allSettled(this.pool.publish(targets, event))
    return outcomes.filter(o => o.status === 'fulfilled').length
  }

  async publishDmRelayList(retries = 3): Promise<void> {
    const targets = this._allRelays()
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        if (attempt === 0) await new Promise(r => setTimeout(r, 2000))
        // Tag ed evento costruiti DOPO l'attesa, non prima: `dmRelayExtras` viene
        // popolato in modo asincrono da reconcileInboxMembership (fetch entitlement).
        // Con lo snapshot preso subito, al login su un device nuovo si catturava una
        // lista SENZA inbox e, dopo i 2s, si sovrascriveva il kind:10050 corretto
        // appena pubblicato dalla riconciliazione → l'inbox spariva dalla lista
        // pubblicata, i mittenti non lo usavano e il push event-driven non partiva.
        const tags = [...new Set([...this.relays, ...useSettingsStore.getState().dmRelayExtras])].map(url => ['relay', url])
        const event = await getCryptoWorker().signEvent(
          { kind: 10050, content: '', created_at: Math.floor(Date.now() / 1000), tags }
        )
        const results = this.pool.publish(targets, event)
        const outcomes = await Promise.allSettled(results)
        const ok = outcomes.filter(o => o.status === 'fulfilled').length
        if (ok > 0) {
          console.debug(`[NostrClient] kind:10050 pubblicato - ${ok}/${outcomes.length} relay`)
          return
        }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      } catch {
        if (attempt === retries - 1) { console.warn('publishDmRelayList: tutti i tentativi falliti'); return }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      }
    }
  }

  async publishDmRelayListRemote(retries = 3): Promise<void> {
    if (!this.remoteSigner) {
      console.warn('publishDmRelayListRemote: signer remoto non disponibile')
      return
    }
    const tags = [...new Set([...this.relays, ...useSettingsStore.getState().dmRelayExtras])].map(url => ['relay', url])
    let event: Event
    try {
      event = await this.remoteSigner.signEvent({
        kind: 10050,
        content: '',
        created_at: Math.floor(Date.now() / 1000),
        tags
      })
    } catch (e) {
      console.warn('publishDmRelayListRemote: firma rifiutata dal signer', e)
      return
    }
    const targets = this._allRelays()
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        if (attempt === 0) await new Promise(r => setTimeout(r, 2000))
        const results = this.pool.publish(targets, event)
        const outcomes = await Promise.allSettled(results)
        const ok = outcomes.filter(o => o.status === 'fulfilled').length
        if (ok > 0) {
          console.debug(`[NostrClient] kind:10050 (NIP-07) pubblicato - ${ok}/${outcomes.length} relay`)
          return
        }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      } catch {
        if (attempt === retries - 1) { console.warn('publishDmRelayListRemote: tutti i tentativi falliti'); return }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      }
    }
  }

  // Subscription per messaggi di gruppo Tipo B (kind:1060) e metadata (39100/39101).
  // I messaggi di gruppo Tipo A (kind:1059) arrivano già via subscribeToMessages e
  // vengono differenziati dopo l'unwrap dalla presenza del tag ["g", groupId].
  // S32 + AUTH deterministico: il problema dei kind:1060 che "spesso ma non
  // sempre" non caricavano era una race tra la REQ e l'handshake AUTH. Risolto
  // passando `onauth` a subscribeMany: se un relay NIP-42 chiude la REQ con
  // "auth-required", nostr-tools autentica e ri-sottoscrive da solo (la
  // resubscribe ri-scarica anche gli storici 1060 perché la REQ riparte col
  // since). Niente più dipendenza dal timing → niente pre-connect bloccante:
  // la REQ parte subito e un relay lento non ritarda più il caricamento.
  // (_activeGroupIds resta usato dal re-fetch in _registerAuth come ridondanza.)
  async subscribeToGroupMessages(
    groupIds: string[],
    onEvent: (event: Event) => void,
    since: number
  ) {
    if (groupIds.length === 0) return null
    this._activeGroupIds = [...new Set([...this._activeGroupIds, ...groupIds])]

    const filter: Filter = {
      kinds: [1060, 39100, 39101],
      since,
      '#g': groupIds
    }
    const subRelays = this._allRelays()

    return this.pool.subscribeMany(
      subRelays,
      filter,
      {
        onauth: this._canAuth() ? this._onauthSigner : undefined,
        onevent: (event) => {
          if (this._isDuplicateLive(event.id)) return
          this._enqueueEvent(event, onEvent)
        }
      }
    )
  }

  // Pubblica un evento di gruppo (kind:1060 Tipo B, 39100, 39101).
  // A differenza dei DM NIP-17 (gift wrap indirizzati al singolo destinatario),
  // gli eventi di gruppo Tipo B non sono indirizzati: vanno broadcastati su
  // _allRelays() (utente + discovery) perché gli altri membri sottoscrivono lì.
  // Pubblicare solo su this.relays faceva sì che chi era su relay diversi non li
  // ricevesse mai.
  async publishGroupEvent(event: Event): Promise<void> {
    return this.publish(event, this._allRelays())
  }

  // ── Chiamate (NIP-AC) ───────────────────────────────────────────────────────

  /**
   * Subscription al signaling delle chiamate: gift wrap EPHEMERAL kind:21059
   * indirizzati a noi. Deliberatamente separata da subscribeToMessages, che ha
   * semantiche opposte su tre punti.
   *
   * 1) `since` all'INDIETRO di 48h, non "adesso". Sembra il contrario di quel che
   *    serve per degli eventi live, ma è l'unico valore che funziona in interop:
   *    NIP-59 permette di randomizzare il created_at del wrap fino a 2 giorni nel
   *    passato, e i relay applicano i filtri anche agli eventi live. Con
   *    `since: adesso`, i wrap di un client che segue NIP-59 alla lettera
   *    verrebbero scartati dal relay e la chiamata non squillerebbe mai. Nessun
   *    rischio di burst storico: i kind 2xxxx non li conserva nessun relay. La
   *    freschezza vera si verifica sull'evento INTERNO (±60s, vedi ephemeralWrap).
   *
   * 2) Nessun `_registerAuth`. Quella funzione, oltre ad autenticare, ri-scarica
   *    gli storici 1059/1060 dopo l'AUTH: per gli ephemeral non c'è storico da
   *    recuperare, sarebbe solo traffico. L'AUTH resta coperto da `onauth`, che è
   *    il percorso deterministico (il relay chiude la REQ con "auth-required",
   *    nostr-tools autentica e ri-sottoscrive da solo).
   *
   * 3) Consegna DIRETTA a onEvent, senza `_enqueueEvent`. La coda è condivisa con
   *    il backfill dei kind:1059: all'avvio con `since: 0` ci finiscono dentro
   *    migliaia di eventi, e un offer accodato dietro a quelli arriverebbe quando
   *    il chiamante ha già riagganciato. Il volume qui è basso (una manciata di
   *    eventi per chiamata), quindi la protezione anti-burst della coda non serve.
   *
   * Il dedup cross-relay resta: lo stesso wrap arriva da più relay.
   */
  async subscribeToCallSignaling(pubkey: string, onEvent: (event: Event) => void) {
    const filter: Filter = {
      kinds: [EPHEMERAL_WRAP_KIND],
      '#p': [pubkey],
      since: Math.floor(Date.now() / 1000) - WRAP_BACKDATE_TOLERANCE_SEC,
    }

    const targets = this._allRelays()
    // Se questa REQ non c'è, o è su relay diversi da quelli su cui pubblica
    // l'altro, non arriva niente e non si vede perché.
    console.debug(`[chiamate] sub segnalazione aperta su ${targets.length} relay:`, targets)

    return this.pool.subscribeMany(targets, filter, {
      onauth: this._canAuth() ? this._onauthSigner : undefined,
      onevent: (event) => {
        if (this._isDuplicateLive(event.id)) {
          console.debug('[chiamate] wrap gia\' visto, ignorato', event.id.slice(0, 8))
          return
        }
        onEvent(event)
      },
    })
  }

  /**
   * Pubblica un wrap di signaling verso il peer. Sorella di publishDmPair, con tre
   * differenze che derivano tutte dal fatto che una chiamata è viva e un DM no.
   *
   * - Nessuna self-copy: un offer verso noi stessi non ha senso e raddoppierebbe
   *   gli eventi proprio quando conta la latenza.
   * - Nessun `fetchDmRelays` di follow-up. In publishDmPair la ri-pubblicazione
   *   tardiva sui relay scoperti dopo è preziosa, perché un DM può arrivare anche
   *   dieci secondi dopo. Qui no: la subscription del peer o è viva adesso, o
   *   l'evento è perso comunque. Si usa solo la cache, che non blocca.
   * - Si pubblica su `_allRelays()` (utente + discovery) e non solo su
   *   `this.relays`. Perché la chiamata parta serve UN relay in comune fra i due
   *   peer, e i discovery relay sono esattamente quelli su cui tutti sono
   *   sottoscritti: includerli alza di molto la probabilità di aggancio, al prezzo
   *   di qualche publish in più su eventi piccoli.
   *
   * Non passa da `publish()` per un motivo solo: quella registra ogni invio nel
   * deliveryTraceStore, e una singola chiamata produce decine di kind:25052 - 
   * il pannello di consegna diventerebbe illeggibile e la traccia dei messaggi
   * veri ci si perderebbe dentro. La semantica di attesa resta la stessa: risolve
   * appena UN relay accetta, rigetta solo se falliscono tutti.
   */
  async publishCallSignal(wrap: Event, peerPubkey: string): Promise<void> {
    const cachedRaw = this.cachedDmRelays(peerPubkey)
    const cached = cachedRaw ?? []
    const targets = [...new Set([...this._allRelays(), ...cached])]
    const results = this.pool.publish(targets, wrap)

    // Se la cache DM-relay del peer e' ancora fredda (es. prima chiamata della
    // sessione), scopre i suoi relay (inclusa la sua inbox) in background e
    // ripubblica lo STESSO wrap firmato (idempotente per event.id) sui relay
    // non ancora raggiunti, senza ritardare l'invio immediato.
    if (cachedRaw === null) {
      void this.fetchDmRelays(peerPubkey)
        .then((discovered) => {
          const extra = discovered.filter((u) => !targets.includes(u))
          if (extra.length === 0) return
          const extraResults = this.pool.publish(extra, wrap)
          void Promise.allSettled(extraResults)
        })
        .catch(() => {})
    }

    // Consuma anche i rifiuti tardivi: senza, ogni relay lento produrrebbe una
    // unhandled rejection dopo che Promise.any ha già risolto.
    //
    // Il conteggio si traccia sempre, non solo quando è zero: davanti a una
    // chiamata che non aggancia la domanda è "su quanti relay è finita, e su
    // quanti di quelli è sottoscritto l'altro", e "almeno uno ha accettato" non
    // la distingue da "uno solo, e non è il suo".
    Promise.allSettled(results).then((outcomes) => {
      const ok = outcomes.filter((o) => o.status === 'fulfilled').length
      // Il kind del wrap è sempre 21059: quello vero è dentro, cifrato, e non
      // si logga. Contano i numeri.
      console.debug(
        `[chiamate] wrap pubblicato: ${ok}/${targets.length} relay, ${cached.length} noti del peer ${peerPubkey.slice(0, 8)}`,
      )
    })

    try {
      await Promise.any(results)
    } catch (e) {
      const errors = e instanceof AggregateError ? e.errors.map(String).join(' | ') : String(e)
      throw new Error(t('nostr.error.callSignalingFailed', { errors }))
    }
  }

  /**
   * Pubblica un wrap destinato ai PROPRI altri dispositivi (es. "ho risposto
   * io", così gli altri smettono di squillare).
   *
   * Deliberatamente NON passa dai DM-relay del destinatario, che qui saremmo noi
   * stessi: il proprio inbox esiste per bufferizzare quando si è offline e per
   * far scattare il push, e qui non serve né l'uno né l'altro. Un device offline
   * non ha niente da zittire, e un push verso sé stessi sarebbe una notifica
   * mentre si sta già parlando. Passando solo dai relay condivisi, il messaggio
   * arriva a chi è online, che è esattamente l'insieme che ci interessa, e il
   * problema del push non si pone alla radice, senza dover marcare nulla in
   * chiaro sulla busta.
   */
  async publishToOwnDevices(wrap: Event): Promise<void> {
    const results = this.pool.publish(this._allRelays(), wrap)
    // Nessuno aspetta questo segnale: se non arriva, l'altro device smette di
    // squillare al timeout come faceva prima. Si consumano i rifiuti e basta.
    const outcomes = await Promise.allSettled(results)
    if (!outcomes.some((o) => o.status === 'fulfilled')) {
      console.debug('[NostrClient] "ho risposto io": nessun relay ha accettato')
    }
  }

  /**
   * Pubblica un singolo gift wrap solo verso il destinatario (nessuna self-copy),
   * instradandolo sui DM-relay del destinatario (inclusa la sua inbox) più i propri.
   */
  async publishToRecipientDmRelays(toRecipient: Event, recipientPubkey: string): Promise<void> {
    const cached = this.cachedDmRelays(recipientPubkey) ?? []
    const recipientTargets = cached.length ? [...new Set([...cached, ...this.relays])] : this.relays
    const followUp = cached.length
      ? null
      : this.fetchDmRelays(recipientPubkey)
          .then((relays) => {
            const extra = relays.filter((r) => !recipientTargets.includes(r))
            return extra.length ? this.publish(toRecipient, extra) : undefined
          })
          .catch(() => undefined)
    await this.publish(toRecipient, recipientTargets)
    if (followUp) await followUp
  }

  /**
   * Sottoscrizione live allo storico chiamate NIP-78 (`kind:30078`, `d="flectos/calls"`).
   * Usa `DEFAULT_RELAYS` + relay utente come ancora condivisa web↔Android.
   */
  async subscribeToCallHistory(pubkey: string, onEvent: (event: Event) => void) {
    const filter: Filter = {
      kinds: [CALL_HISTORY_KIND],
      authors: [pubkey],
      '#d': [CALL_HISTORY_D],
      limit: 1,
    }
    const targets = [...new Set([...DEFAULT_RELAYS, ...this.relays])]
    return this.pool.subscribeMany(targets, filter, {
      onauth: this._canAuth() ? this._onauthSigner : undefined,
      onevent: (event) => {
        if (this._isDuplicateLive(event.id)) return
        onEvent(event)
      },
    })
  }

  /** I relay configurati dall'utente (esclusi i discovery). */
  getUserRelays(): readonly string[] {
    return this.relays
  }

  updateRelays(relays: string[]) {
    this.pool.close(this._allRelays())
    this.relays = relays
  }

  close() {
    this.pool.close(this._allRelays())
    this.profilePool.close([...this.profileRelaysOpened])
  }
}
