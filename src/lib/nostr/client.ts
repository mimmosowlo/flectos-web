import { SimplePool, finalizeEvent } from 'nostr-tools'
import type { Event, Filter, EventTemplate } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils'
import { useDebugStore } from '../../store/debugStore'

// Sessione 19: set fisso di "big relay" della rete Nostr.
// Usato SIA per pubblicare kind:10050 SIA per sottoscrivere kind:1059,
// in aggiunta ai relay configurati dall'utente. Serve a intercettare i
// Gift Wrap inviati da client esterni (Amethyst, ecc.) che seguono
// l'Outbox Model e pubblicano sui relay popolari del destinatario.
const DISCOVERY_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.nostr.band',
  'wss://relay.primal.net',
  'wss://nostr.wine',
  'wss://relay.snort.social'
]

export class NostrClient {
  private pool: SimplePool
  private relays: string[]

  // NIP-42: chiave privata per firma AUTH (kind:22242) con login a chiave importata.
  // Con login NIP-07 resta null: la firma AUTH è delegata a window.nostr.signEvent.
  private privkey: Uint8Array | null = null

  // Sessione 20 (BUG-20): true quando il login è NIP-07.
  // Necessario perché con NIP-07 privkey è null ma l'AUTH NIP-42 va
  // comunque eseguito — altrimenti damus/snort non servono i kind:1059.
  private useNip07Auth = false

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

  // Token-bucket: max 50 eventi unici/s verso l'handler decrypt.
  // Difende il main thread da relay che inviano burst di eventi unici a raffica.
  private _bucket = { tokens: 50, lastRefill: Date.now() }
  private static readonly BUCKET_RATE = 50   // token/s
  private static readonly BUCKET_MAX  = 50

  private _consumeToken(): boolean {
    const now = Date.now()
    const elapsed = now - this._bucket.lastRefill
    this._bucket.tokens = Math.min(
      NostrClient.BUCKET_MAX,
      this._bucket.tokens + elapsed / 1000 * NostrClient.BUCKET_RATE
    )
    this._bucket.lastRefill = now
    if (this._bucket.tokens < 1) return false
    this._bucket.tokens--
    return true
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

  constructor(relays: string[]) {
    this.pool = new SimplePool()
    this.relays = relays
  }

  // Imposta chiavi per rispondere ai challenge NIP-42 con chiave importata.
  // Chiamare PRIMA di subscribeToMessages().
  setKeys(privkey: Uint8Array, _pubkey: string) {
    this.privkey = privkey
    this.useNip07Auth = false
  }

  // Sessione 20 (BUG-20): attiva l'AUTH NIP-42 via estensione NIP-07.
  // Con login NIP-07 non esiste una privkey in chiaro: setKeys() non è
  // chiamabile, quindi prima di questo fix _registerAuth veniva saltato
  // del tutto e i relay con AUTH (damus, snort) non consegnavano i
  // kind:1059 → EOSE ricevuto, zero eventi. Chiamare PRIMA di
  // subscribeToMessages() quando loginMethod === 'nip07'.
  enableNip07Auth() {
    this.useNip07Auth = true
  }

  // True se è disponibile un qualsiasi metodo per firmare l'AUTH NIP-42.
  private _canAuth(): boolean {
    return this.privkey !== null || this.useNip07Auth
  }

  // Sessione 19: unione tra relay utente e DISCOVERY_RELAYS, deduplicata.
  private _allRelays(): string[] {
    return [...new Set([...this.relays, ...DISCOVERY_RELAYS])]
  }

  // Sessione 20 (BUG-20): firma l'evento AUTH (kind:22242).
  // - login a chiave importata → finalizeEvent con la privkey in RAM
  // - login NIP-07 → window.nostr.signEvent (la chiave non lascia mai
  //   l'estensione, coerente con la policy di 🔐 Sicurezza & Privacy)
  private async _signAuthEvent(evt: EventTemplate): Promise<Event> {
    if (this.privkey) {
      return finalizeEvent(evt, this.privkey)
    }
    if (this.useNip07Auth) {
      if (!window.nostr?.signEvent) {
        throw new Error('estensione NIP-07 non disponibile per firma AUTH')
      }
      return await window.nostr.signEvent(evt) as Event
    }
    throw new Error('nessun metodo di firma AUTH disponibile')
  }

  // Registra l'handler NIP-42 su un relay GIÀ connesso.
  // Dopo l'AUTH, ri-fetcha gli storici su quel relay perché il relay
  // non li rimanda automaticamente dopo l'autenticazione.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _registerAuth(relay: any, pubkey: string, onEvent: (event: Event) => void, since: number) {
    if (!this._canAuth()) return
    const filter = {
      kinds: [1059],
      since,
      '#p': [pubkey]
    } as Filter

    relay._onauth = async (challenge: string) => {
      useDebugStore.getState().markAuth(relay.url, 'requested') // Sessione 20
      try {
        await relay.auth(async (evt: EventTemplate) => {
          const signed = await this._signAuthEvent(evt)
          console.debug('[NostrClient] AUTH firmata per', relay.url, 'challenge:', challenge.slice(0, 8))
          return signed
        })
        useDebugStore.getState().markAuth(relay.url, 'ok') // Sessione 20
        console.debug('[NostrClient] AUTH completata su', relay.url, '— re-fetch storici')
        const events = await this.pool.querySync([relay.url], filter)
        console.debug('[NostrClient] re-fetch post-AUTH:', events.length, 'eventi da', relay.url)
        events.forEach((ev) => {
          // Stesso filtro dedup del path subscribeMany: evita di richiamare
          // existsById/decrypt per eventi già consegnati live da altri relay.
          if (this._isDuplicateLive(ev.id)) return
          useDebugStore.getState().addEvent({
            id: ev.id,
            receivedAt: Math.floor(Date.now() / 1000),
            createdAt: ev.created_at,
            relayHint: 'refetch'
          })
          onEvent(ev)
        })
      } catch (e) {
        useDebugStore.getState().markAuth(relay.url, 'failed', String(e)) // Sessione 20
        console.warn('[NostrClient] AUTH/re-fetch fallita su', relay.url, e)
      }
    }
  }

  // S31: async perché attende ensureRelay + registrazione _onauth su tutti i
  // relay prima di aprire la REQ (vedi commento sul fix timing AUTH sotto).
  // since: timestamp da cui recuperare gli eventi. Passato da ChatLayout in base
  // all'ultimo messaggio noto in IndexedDB — evita di scaricare eventi già salvati
  // e permette di recuperare tutta la storia al primo avvio (o dopo un clear DB).
  async subscribeToMessages(pubkey: string, onEvent: (event: Event) => void, since: number) {
    const filter = {
      kinds: [1059],
      since,
      '#p': [pubkey]
    } as Filter

    const subRelays = this._allRelays()
    console.debug('[NostrClient] subscribeToMessages — pubkey:', pubkey.slice(0, 8), '— since:', new Date(since * 1000).toISOString(), '— relay:', subRelays)

    // Sessione 20 (BUG-20): registra nel pannello lo stato d'avvio.
    useDebugStore.getState().markSubStart(
      subRelays,
      this.privkey ? 'privkey' : this.useNip07Auth ? 'nip07' : 'none'
    )

    // S31 FIX TIMING AUTH: registra _onauth su ogni relay PRIMA di subscribeMany.
    // Problema precedente: subscribeMany apriva la REQ e i relay NIP-42 rispondevano
    // subito con ["AUTH", challenge]; se ensureRelay + _registerAuth giravano dopo,
    // relay._onauth era ancora undefined quando il challenge arrivava → challenge
    // perso → subscription non autenticata → nessun evento live (gli storici si
    // recuperavano solo al reload via querySync). Pre-creando le connessioni e
    // registrando _onauth prima della REQ, l'handler è pronto quando arriva il
    // challenge. ensureRelay riusa la connessione: subscribeMany non ne apre doppioni.
    //
    // BUG-TIMEOUT FIX: ensureRelay senza timeout blocca Promise.all indefinitamente
    // se un relay è irraggiungibile (black-hole TCP). Con Promise.race + 15s timeout
    // ogni relay fallisce velocemente e la subscription si apre comunque sugli altri.
    const ensureWithTimeout = (url: string) =>
      Promise.race([
        this.pool.ensureRelay(url),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`ensureRelay timeout: ${url}`)), 15_000)
        )
      ])

    if (this._canAuth()) {
      await Promise.all(subRelays.map(async (url) => {
        try {
          const relay = await ensureWithTimeout(url)
          this._registerAuth(relay, pubkey, onEvent, since)
        } catch (e) {
          console.warn('[NostrClient] ensureRelay/pre-AUTH fallito per', url, e)
        }
      }))
    } else {
      console.warn('[NostrClient] nessun metodo AUTH attivo — i relay NIP-42 non serviranno kind:1059')
      useDebugStore.getState().log('⚠️ AUTH non attivo: relay con NIP-42 non consegneranno messaggi')
    }

    const sub = this.pool.subscribeMany(
      subRelays,
      [filter],
      {
        onevent: (event) => {
          if (this._isDuplicateLive(event.id)) {
            // Stesso evento già consegnato in questa sessione (da un altro
            // relay) → niente di nuovo, ma non è una perdita.
            return
          }
          if (!this._consumeToken()) {
            console.warn('[NostrClient] token-bucket esaurito — evento scartato:', event.id.slice(0, 8))
            return
          }
          console.debug('[NostrClient] evento ricevuto — id:', event.id.slice(0, 8), 'kind:', event.kind)
          useDebugStore.getState().addEvent({
            id: event.id,
            receivedAt: Math.floor(Date.now() / 1000),
            createdAt: event.created_at,
            relayHint: 'sub'
          })
          onEvent(event)
        },
        oneose: () => {
          console.debug('[NostrClient] EOSE — fine eventi storici, in ascolto live')
          useDebugStore.getState().markEose()
        }
      }
    )

    return sub
  }

  async publish(event: Event): Promise<void> {
    const results = this.pool.publish(this.relays, event)
    const outcomes = await Promise.allSettled(results)
    const succeeded = outcomes.filter(o => o.status === 'fulfilled')
    if (succeeded.length === 0) {
      const errors = outcomes
        .filter((o): o is PromiseRejectedResult => o.status === 'rejected')
        .map(o => String(o.reason))
      throw new Error(`Publish fallito su tutti i relay: ${errors.join(' | ')}`)
    }
    console.debug(`[NostrClient] publish ok — ${succeeded.length}/${outcomes.length} relay`)
  }

  // Fetch del kind:0 su tutti i relay (utente + discovery): relay.nostr.band
  // e gli altri big-relay hanno la copertura profili più ampia, mentre l'utente
  // potrebbe avere solo relay DM-friendly. pool.get ritorna il primo evento ricevuto.
  async fetchProfile(pubkey: string): Promise<Event | null> {
    return this.pool.get(this._allRelays(), { kinds: [0], authors: [pubkey] })
  }

  async publishDmRelayList(privkeyHex: string, retries = 3): Promise<void> {
    const tags = this.relays.map(url => ['relay', url])
    const event = finalizeEvent(
      { kind: 10050, content: '', created_at: Math.floor(Date.now() / 1000), tags },
      hexToBytes(privkeyHex)
    )
    const targets = this._allRelays()
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        if (attempt === 0) await new Promise(r => setTimeout(r, 2000))
        const results = this.pool.publish(targets, event)
        const outcomes = await Promise.allSettled(results)
        const ok = outcomes.filter(o => o.status === 'fulfilled').length
        if (ok > 0) {
          console.debug(`[NostrClient] kind:10050 pubblicato — ${ok}/${outcomes.length} relay`)
          return
        }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      } catch {
        if (attempt === retries - 1) { console.warn('publishDmRelayList: tutti i tentativi falliti'); return }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      }
    }
  }

  async publishDmRelayListNip07(retries = 3): Promise<void> {
    if (!window.nostr?.signEvent) {
      console.warn('publishDmRelayListNip07: estensione NIP-07 non disponibile')
      return
    }
    const tags = this.relays.map(url => ['relay', url])
    let event: Event
    try {
      event = await window.nostr.signEvent({
        kind: 10050,
        content: '',
        created_at: Math.floor(Date.now() / 1000),
        tags
      }) as Event
    } catch (e) {
      console.warn('publishDmRelayListNip07: firma rifiutata dall\'estensione', e)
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
          console.debug(`[NostrClient] kind:10050 (NIP-07) pubblicato — ${ok}/${outcomes.length} relay`)
          return
        }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      } catch {
        if (attempt === retries - 1) { console.warn('publishDmRelayListNip07: tutti i tentativi falliti'); return }
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
      }
    }
  }

  updateRelays(relays: string[]) {
    this.pool.close(this._allRelays())
    this.relays = relays
  }

  close() {
    this.pool.close(this._allRelays())
  }
}
