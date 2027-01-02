// Integrazione client dell'inbox relay (Fase 4, Pezzo 5).
// - inboxRelayUrl: <host>/<pubkey> (indirizzamento per-pubkey).
// - publishInboxDmRelay: pubblica il kind:10050 includendo il proprio inbox →
//   i mittenti recapitano lì i gift wrap (retention). Da chiamare all'attivazione.
// - subscribeInbox: legge i gift wrap conservati facendo NIP-42 AUTH, e li passa
//   alla stessa pipeline dei messaggi (onEvent) → retention "consumata" al login.

import { SimplePool, verifyEvent, type EventTemplate, type Event } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'
import { getEntitlementStatus, type EntitlementStatus } from './entitlementClient'
import { signEventAny } from './nip51Mute'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'
import { useAuthStore } from '../../store/authStore'
import { useInboxStatusStore } from '../../store/inboxStatusStore'
import { useContactsStore } from '../../store/contactsStore'
import { hasUnreadableBlob, createEncryptedStorage } from '../crypto/encryptedStorage'
import { unwrapGiftWrapAny } from './nip17'


// Tetto ai relay dichiarati nel kind:10050. La fusione con quanto pubblicato da
// altri client può far crescere la lista, e ogni relay dichiarato costa una
// connessione a OGNI mittente, a ogni invio. L'inbox è messa per prima, quindi
// sopravvive sempre al taglio. Allineato a MAX_PUBLISHED_DM_RELAYS dell'app Android.
const MAX_PUBLISHED_DM_RELAYS = 8

// Allowlist esplicite dei kind accettati sui flussi dell'inbox (SEC-01).
export const INBOX_EVENT_KINDS = new Set<number>([1059, 1060, 39100, 39101])
export const INBOX_CALL_SIGNAL_KINDS = new Set<number>([21059])
export const INBOX_CALL_HISTORY_KINDS = new Set<number>([30078])

/** Verifica forma, kind ammesso, tag attesi e firma Schnorr BIP340 (SEC-01). */
export function isValidInboxEvent(
  ev: unknown,
  allowedKinds: ReadonlySet<number>,
  opts?: { recipientPubkey?: string; authorPubkey?: string; dTag?: string },
): ev is Event {
  if (!ev || typeof ev !== 'object') return false
  const candidate = ev as Event
  if (typeof candidate.kind !== 'number' || !allowedKinds.has(candidate.kind)) return false
  if (opts?.recipientPubkey && (candidate.kind === 1059 || candidate.kind === 21059)) {
    if (!Array.isArray(candidate.tags) || !candidate.tags.some((t) => Array.isArray(t) && t[0] === 'p' && t[1] === opts.recipientPubkey)) {
      return false
    }
  }
  if (opts?.authorPubkey && candidate.pubkey !== opts.authorPubkey) return false
  if (opts?.dTag) {
    if (!Array.isArray(candidate.tags) || !candidate.tags.some((t) => Array.isArray(t) && t[0] === 'd' && t[1] === opts.dTag)) {
      return false
    }
  }
  return verifyEvent({
    id: candidate.id,
    pubkey: candidate.pubkey,
    created_at: candidate.created_at,
    kind: candidate.kind,
    tags: candidate.tags,
    content: candidate.content,
    sig: candidate.sig,
  })
}

/** URL del relay inbox per una pubkey: <host>/<pubkey>. Vuoto se host non impostato. */
export function inboxRelayUrl(pubkey: string, host?: string): string {
  const h = (host ?? useSettingsStore.getState().inboxHost).replace(/\/+$/, '')
  return h && pubkey ? `${h}/${pubkey}` : ''
}

/**
 * Pubblica la lista DM-relay NIP-17 (kind:10050) includendo il proprio inbox relay,
 * così i mittenti recapitano i gift wrap lì. Best-effort.
 */export async function publishInboxDmRelay(
  pubkey: string,
  loginMethod: LoginMethod,
  includeInbox = true,
): Promise<void> {
  const relays = useRelayStore.getState().relays
  const inbox = inboxRelayUrl(pubkey)
  if (!inbox || relays.length === 0) return
  // FONDE con il kind:10050 già pubblicato invece di sostituirlo. La lista relay è
  // locale a ogni dispositivo e non viene sincronizzata: app e sito ne hanno di
  // diverse. Riscrivendo la dichiarazione con la sola lista di questo client si
  // cancellano i relay aggiunti dall'altro, e chi scrive smette di recapitare lì
  // senza alcun errore visibile. Senza questa fusione anche sul web, i due client
  // si rimpallerebbero la dichiarazione a ogni pubblicazione.
  const existing = await fetchOwnDmRelayList(pubkey).catch(() => null)
  let declared = (existing?.tags ?? [])
    .filter((t) => t[0] === 'relay' && typeof t[1] === 'string' && t[1].startsWith('wss://'))
    .map((t) => t[1])
  if (!includeInbox) {
    // Spegnimento: l'inbox va tolta ANCHE da ciò che era già dichiarato.
    // Senza questa riga la fusione la rimetterebbe dentro leggendola dal
    // proprio 10050 precedente, e la pubblicazione "senza inbox" ne
    // produrrebbe una identica a prima, cioè lo spegnimento non arriverebbe
    // mai ai mittenti.
    declared = declared.filter((u) => u.toLowerCase() !== inbox.toLowerCase())
  }
  // L'inbox per prima: così sopravvive al cap, stessa trappola già vista in lettura
  // (pickDmRelays). Il cap evita che l'unione cresca senza limite, ogni relay
  // dichiarato costa una connessione a OGNI mittente, a ogni invio.
  const urls = [...new Set([...(includeInbox ? [inbox] : []), ...relays, ...declared])]
    .slice(0, MAX_PUBLISHED_DM_RELAYS)
  const template: EventTemplate = {
    kind: 10050,
    content: '',
    created_at: Math.floor(Date.now() / 1000),
    tags: urls.map((u) => ['relay', u]),
  }
  const signed = await signEventAny(template, loginMethod)
  const pool = new SimplePool()
  try {
    await Promise.allSettled(pool.publish(relays, signed))
  } finally {
    pool.close(relays)
  }
}

/**
 * Legge il PROPRIO kind:10050 dai relay. Nessuna firma: è un evento pubblico,
 * quindi funziona anche quando il signer non è disponibile, che è esattamente il
 * caso in cui serve (bunker NIP-46 irraggiungibile, offline).
 */
async function fetchOwnDmRelayList(pubkey: string): Promise<Event | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null
  const pool = new SimplePool()
  try {
    return await Promise.race([
      pool.get(relays, { kinds: [10050], authors: [pubkey] }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
    ])
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}

/**
 * Rete di riserva all'entitlement: deduce l'inbox dal proprio kind:10050. Può solo
 * AGGIUNGERLA a `dmRelayExtras`, mai toglierla.
 *
 * L'asimmetria non è pigrizia, è la lezione di un bug reale sull'app Android: lì la
 * stessa idratazione era autorevole in entrambe le direzioni, e una copia stantia del
 * 10050 servita da un relay, un replaceable, quindi capita, spegneva l'inbox appena
 * accesa. I due errori non costano uguale: tenerla accesa a torto lascia un relay
 * inerte in lista (il server rifiuta comunque le scritture di chi non ha il piano),
 * spegnerla a torto rompe in silenzio consegna dei messaggi e push.
 *
 * Ritorna true se l'ha aggiunta. Non pubblica nulla: pubblicare richiederebbe una
 * firma, e qui siamo proprio nel caso in cui il signer può non rispondere.
 */
async function hydrateInboxFromOwnDmRelayList(pubkey: string): Promise<boolean> {
  const url = inboxRelayUrl(pubkey)
  if (!url) return false
  if (useSettingsStore.getState().dmRelayExtras.includes(url)) return false
  // Stessa ragione del controllo in reconcileInboxMembership, e qui è ancora
  // più insidiosa: subito dopo lo spegnimento il proprio kind:10050 sui relay
  // elenca ANCORA l'inbox (è replaceable, i relay servono copie stantie), e
  // dedurne che l'utente la voglia riaccendeva proprio ciò che aveva spento.
  if (useSettingsStore.getState().inboxOptOut[pubkey]) return false
  const event = await fetchOwnDmRelayList(pubkey)
  if (!event) return false
  const listed = event.tags.some(
    (t) => t[0] === 'relay' && typeof t[1] === 'string' && t[1].toLowerCase() === url.toLowerCase(),
  )
  if (!listed) return false
  console.debug('[inbox] entitlement non raggiungibile: inbox dedotta dal proprio kind:10050')
  useSettingsStore.getState().addDmRelayExtra(url)
  return true
}

/**
 * Riconcilia l'appartenenza dell'inbox a `dmRelayExtras` in base all'entitlement
 * server-side (per-pubkey). `dmRelayExtras` è LOCALE (localStorage): su un nuovo
 * dispositivo va popolato, altrimenti l'inbox non compare nella lista relay e la
 * sottoscrizione non parte finché non si aprono le Impostazioni. Da chiamare
 * all'avvio (ChatLayout) oltre che dalla sezione Inbox. Ritorna lo status (o null
 * se non recuperabile → in quel caso NON tocca dmRelayExtras, per non rimuovere
 * l'inbox per un errore di rete transitorio).
 */
export interface EsitoRiconciliazione {
  stato: EntitlementStatus | null
  /**
   * Perché non abbiamo lo stato. Esiste perché "non verificabile" copriva due
   * cause opposte che la UI mostrava identiche, e che richiedono azioni
   * diverse: `host-mancante` è una configurazione locale rotta e riprovare non
   * servirà MAI; `verifica-fallita` è la rete o il signer, e riprovare può
   * bastare. Senza questa distinzione un utente bloccato sul giallo non ha modo
   * di sapere quale dei due gli sia capitato, e nemmeno noi.
   */
  motivo?: 'host-mancante' | 'verifica-fallita'
  /** Messaggio dell'errore sottostante (status HTTP o eccezione del signer). */
  dettaglio?: string
}

export async function reconcileInboxMembership(pubkey: string, loginMethod: LoginMethod): Promise<EsitoRiconciliazione> {
  const store = useSettingsStore.getState()
  const url = inboxRelayUrl(pubkey)
  // FIX correlazione identità: `dmRelayExtras` è nel settingsStore GLOBALE (non
  // per-account). Cambiando identità vi restavano gli inbox di ALTRE tue pubkey
  // (`<host>/<altraPubkey>`), che publishDmRelayList pubblicava nel proprio
  // kind:10050 → collegava le identità. Qui li rimuoviamo (sincrono, prima che
  // l'effect di publishDmRelayList giri): teniamo solo l'inbox della pubkey
  // corrente. Gli altri relay custom dell'utente NON vengono toccati.
  const host = store.inboxHost.replace(/\/+$/, '')
  if (host) {
    for (const extra of [...store.dmRelayExtras]) {
      if (extra !== url && extra.startsWith(host + '/') && /\/[0-9a-f]{64}$/i.test(extra)) {
        store.removeDmRelayExtra(extra)
      }
    }
  }
  if (!url) return { stato: null, motivo: 'host-mancante' }
  let s: EntitlementStatus
  try {
    s = await getEntitlementStatus({ service: 'inbox', loginMethod })
  } catch (e) {
    // L'entitlement è la fonte autorevole, sa anche degli abbonamenti scaduti,
    // cosa che il 10050 non può sapere, ma quando non risponde restavamo senza
    // inbox su un dispositivo nuovo, perché `dmRelayExtras` è locale e vuoto.
    // Caso concreto: login NIP-46 con il bunker irraggiungibile all'avvio.
    const riserva = await hydrateInboxFromOwnDmRelayList(pubkey).catch(() => false)
    const st = (e as { status?: number } | null)?.status
    return {
      stato: null,
      motivo: 'verifica-fallita',
      dettaglio: [
        st ? `HTTP ${st}` : (e instanceof Error ? e.message : t('errors.unknown')),
        riserva ? t('nostr.inbox.resumedFromPublishedList') : null,
      ].filter(Boolean).join(' · '),
    }
  }
  const had = useSettingsStore.getState().dmRelayExtras.includes(url)
  if (s.active) {
    // L'utente l'ha spenta di proposito: non riaccenderla. Questa funzione gira
    // a ogni avvio (ChatLayout) e a ogni apertura delle impostazioni, quindi
    // senza questo controllo lo spegnimento non sopravviveva a un reload, i
    // messaggi continuavano a passare da un relay dell'operatore, e l'utente
    // credeva di averlo escluso. L'entitlement dice che PUÒ usarla, non che la
    // VUOLE: la volontà sta solo in inboxOptOut.
    if (useSettingsStore.getState().inboxOptOut[pubkey]) {
      if (had) store.removeDmRelayExtra(url)
      return { stato: s }
    }
    if (!had) {
      store.addDmRelayExtra(url)
      void publishInboxDmRelay(pubkey, loginMethod) // assicura l'inbox nel proprio kind:10050
    }
  } else if (had) {
    store.removeDmRelayExtra(url)
  }
  return { stato: s }
}

/**
 * FL-01 (audit 2026-09-21): verbo sul relay inbox su una connessione DEDICATA.
 *
 * Il purge e il contatore del budget sono azioni rare e manuali: non hanno senso
 * sulla subscription sempre aperta, che resta così com'è (meno rischio di
 * regressione sui messaggi). Qui si apre, si fa NIP-42 AUTH come la subscription,
 * si manda il verbo e si aspetta la risposta, con un timeout.
 *
 * Ritorna il messaggio che soddisfa `match`, o null su timeout/errore.
 */
/** Esito di un verbo inbox: o la risposta del relay, o il motivo del silenzio. */
export type InboxVerbResult =
  | { ok: true; msg: unknown[] }
  | { ok: false; reason: 'timeout' | 'unreachable' | 'no-host' }

async function runInboxVerb(
  pubkey: string,
  loginMethod: LoginMethod,
  verb: unknown[],
  match: (msg: unknown[]) => boolean,
  timeoutMs = 8000,
): Promise<InboxVerbResult> {
  const url = inboxRelayUrl(pubkey)
  if (!url) return { ok: false, reason: 'no-host' }
  return await new Promise<InboxVerbResult>((resolve) => {
    let ws: WebSocket | null = null
    let done = false
    let inviato = false
    let authId = ''
    const finish = (v: InboxVerbResult) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { ws?.close() } catch { /* già chiusa */ }
      resolve(v)
    }
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs)
    try {
      ws = new WebSocket(url)
    } catch {
      finish({ ok: false, reason: 'unreachable' })
      return
    }
    ws.onmessage = async (ev) => {
      let msg: unknown
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '')
      } catch {
        return
      }
      if (!Array.isArray(msg)) return
      if (msg[0] === 'AUTH' && typeof msg[1] === 'string') {
        try {
          const auth = await signEventAny(
            {
              kind: 22242,
              content: '',
              created_at: Math.floor(Date.now() / 1000),
              tags: [['relay', url], ['challenge', msg[1]]],
            },
            loginMethod,
          )
          if (done) return
          authId = auth.id
          ws?.send(JSON.stringify(['AUTH', auth]))
        } catch {
          // Senza AUTH il verbo non ha senso: il DO pretende la firma del titolare.
          finish({ ok: false, reason: 'unreachable' })
        }
        return
      }
      // Attendi l'esito dell'AUTH (match su authId quando noto): solo se ok si
      // invia il verbo una volta sola; su rifiuto esci subito senza attendere timeout.
      if (!inviato && msg[0] === 'OK' && (!authId || msg[1] === authId)) {
        if (msg[2] !== true) {
          finish({ ok: false, reason: 'unreachable' })
          return
        }
        inviato = true
        ws?.send(JSON.stringify(verb))
        return
      }
      if (inviato && match(msg)) finish({ ok: true, msg })
    }
    ws.onerror = () => finish({ ok: false, reason: 'unreachable' })
    ws.onclose = () => finish({ ok: false, reason: 'unreachable' })
  })
}

/** True when the personal inbox URL is configured and currently enabled in `dmRelayExtras`. */
export function hasActiveInbox(pubkey: string): boolean {
  const url = inboxRelayUrl(pubkey)
  if (!url) return false
  const target = url.toLowerCase()
  return useSettingsStore.getState().dmRelayExtras.some((u) => u.toLowerCase() === target)
}

/**
 * Publishes an owner-signed event to the personal inbox after completing NIP-42 AUTH [SEC-21].
 * Returns false immediately without opening a WebSocket when the inbox is not active.
 */
export async function publishEventToInbox(
  pubkey: string,
  loginMethod: LoginMethod,
  event: Event,
  timeoutMs = 8000,
): Promise<boolean> {
  if (!hasActiveInbox(pubkey)) return false
  const r = await runInboxVerb(
    pubkey,
    loginMethod,
    ['EVENT', event],
    (m) => m[0] === 'OK' && m[1] === event.id,
    timeoutMs,
  )
  return r.ok && r.msg[2] === true
}

/**
 * La selezione avviene solo dopo decifratura sul dispositivo: il relay non
 * conosce autore reale o rubrica. Payload indecifrabili e gruppi si conservano.
 * `all` è riservato al flusso esplicito di cancellazione dell'account e continua
 * a inviare soltanto ID enumerati, mai un PURGE senza selezione.
 */
export async function purgeInbox(
  pubkey: string,
  loginMethod: LoginMethod,
  timeoutMs = 120_000,
  scope: 'unknown' | 'all' = 'unknown',
): Promise<{ ok: boolean; message: string }> {
  const url = inboxRelayUrl(pubkey)
  if (!url) return { ok: false, message: 'no-host' }
  if (useAuthStore.getState().publicKey !== pubkey) return { ok: false, message: 'identity-changed' }
  if (scope === 'unknown') {
    if (hasUnreadableBlob('flectos-contacts')) return { ok: false, message: 'contacts-locked' }
    const stored = localStorage.getItem(`flectos-contacts::${pubkey}`) ?? localStorage.getItem('flectos-contacts')
    if (stored !== null && await createEncryptedStorage().getItem('flectos-contacts') === null) {
      return { ok: false, message: 'contacts-locked' }
    }
    await useContactsStore.persist.rehydrate()
    if (!useContactsStore.persist.hasHydrated()) return { ok: false, message: 'contacts-locked' }
  }
  return new Promise((resolve) => {
    let ws: WebSocket | null = null
    let done = false
    let authed = false
    let authId = ''
    let cursor = ''
    let pageDone = false
    let pendingIds: string[] = []
    let purged = 0
    let busy = false
    let activeIdentity = true
    const stopIdentity = useAuthStore.subscribe((state, previous) => {
      if (state.publicKey !== previous.publicKey || state.loginMethod !== previous.loginMethod) {
        activeIdentity = false
        finish(false, 'identity-changed')
      }
    })
    const finish = (ok: boolean, message: string) => {
      if (done) return
      if (ok && purged > 0) useInboxStatusStore.getState().setFull(pubkey, false)
      done = true
      clearTimeout(timer)
      stopIdentity()
      try { ws?.close() } catch { /* già chiusa */ }
      resolve({ ok, message })
    }
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs)
    const current = () => !done && activeIdentity && useAuthStore.getState().publicKey === pubkey
    const nextPage = () => {
      if (!current()) { finish(false, 'identity-changed'); return }
      ws?.send(JSON.stringify(['CLEANUP_SCAN', cursor]))
    }
    try { ws = new WebSocket(url) } catch { finish(false, 'unreachable'); return }
    ws.onmessage = async (ev) => {
      if (done || busy) return
      let msg: unknown
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '') } catch { return }
      if (!Array.isArray(msg)) return
      if (msg[0] === 'AUTH' && typeof msg[1] === 'string' && !authed) {
        busy = true
        try {
          const auth = await signEventAny({ kind: 22242, content: '', created_at: Math.floor(Date.now() / 1000),
            tags: [['relay', url], ['challenge', msg[1]]], }, loginMethod)
          if (!current()) return
          authId = auth.id
          ws?.send(JSON.stringify(['AUTH', auth]))
        } catch { finish(false, 'unreachable') }
        finally { busy = false }
        return
      }
      if (!authed && msg[0] === 'OK' && msg[1] === authId && authId) {
        if (msg[2] !== true) { finish(false, 'auth-failed'); return }
        authed = true
        nextPage()
        return
      }
      if (!authed) return
      if (msg[0] === 'CLOSED') { finish(false, String(msg[2] ?? 'rejected')); return }
      if (msg[0] === 'CLEANUP_SCAN') {
        const page = msg[1] as { events?: unknown; cursor?: unknown; done?: unknown } | null
        if (!page || !Array.isArray(page.events) || page.events.length > 16 || typeof page.cursor !== 'string' ||
            typeof page.done !== 'boolean' || (!page.done && page.cursor <= cursor)) {
          finish(false, 'bad-page'); return
        }
        busy = true
        pendingIds = []
        const candidateAuthors = new Map<string, string>()
        try {
          for (const event of page.events) {
            if (!current()) { finish(false, 'identity-changed'); return }
            // Ignora tutto ciò che non è un wrap valido indirizzato a noi.
            if (!verifyEvent(event as Event) || (event as Event).kind !== 1059 ||
                !(event as Event).tags.some(tag => tag[0] === 'p' && tag[1] === pubkey)) continue
            if (scope === 'all') { pendingIds.push((event as Event).id); continue }
            try {
              const rumor = await unwrapGiftWrapAny(event as Event, loginMethod)
              // Rileggere la rubrica dopo ogni await rispetta un contatto appena
              // aggiunto mentre la pulizia è in corso.
              if (rumor.senderPubkey !== pubkey && !rumor.groupId &&
                  !useContactsStore.getState().isContact(pubkey, rumor.senderPubkey)) {
                pendingIds.push((event as Event).id)
                candidateAuthors.set((event as Event).id, rumor.senderPubkey)
              }
            } catch { /* non classificabile: preserva, non indovinare */ }
          }
          if (!current()) { finish(false, 'identity-changed'); return }
          if (scope === 'unknown') pendingIds = pendingIds.filter(id =>
            !useContactsStore.getState().isContact(pubkey, candidateAuthors.get(id)!))
          cursor = page.cursor
          pageDone = page.done
          if (pendingIds.length) ws?.send(JSON.stringify(['PURGE', pendingIds]))
          else if (pageDone) finish(true, `purged: ${purged}`)
          else nextPage()
        } finally { busy = false }
        return
      }
      if (msg[0] === 'OK' && msg[1] === 'purge' && pendingIds.length) {
        if (msg[2] !== true) { finish(false, String(msg[3] ?? 'rejected')); return }
        const count = /^purged: (\d+)$/.exec(String(msg[3] ?? ''))
        if (!count || Number(count[1]) > pendingIds.length) { finish(false, 'bad-count'); return }
        purged += Number(count[1])
        pendingIds = []
        if (pageDone) finish(true, `purged: ${purged}`)
        else nextPage()
      }
    }
    ws.onerror = () => finish(false, 'unreachable')
    ws.onclose = () => finish(false, 'unreachable')
  })
}

/**
 * FL-01: consumo del budget dei wrap di terzi, per il contatore nella UI.
 * Ritorna null se il relay non risponde (nessun dato inventato).
 */
export async function fetchInboxBudget(
  pubkey: string,
  loginMethod: LoginMethod,
): Promise<{ used: number; budget: number; evicted: number } | null> {
  const r = await runInboxVerb(pubkey, loginMethod, ['BUDGET'], (m) => m[0] === 'BUDGET')
  if (!r.ok || typeof r.msg[1] !== 'object' || r.msg[1] === null) return null
  const b = r.msg[1] as { used?: unknown; budget?: unknown; evicted?: unknown; full?: unknown }
  if (typeof b.full === 'boolean') useInboxStatusStore.getState().setFull(pubkey, b.full)
  return {
    used: typeof b.used === 'number' ? b.used : 0,
    budget: typeof b.budget === 'number' ? b.budget : 0,
    evicted: typeof b.evicted === 'number' ? b.evicted : 0,
  }
}

/**
 * Legge i gift wrap conservati sull'inbox relay. Apre la WS, fa NIP-42 AUTH col
 * proprio signer, poi REQ dei kind:1059 a sé indirizzati e li passa a onEvent
 * (stessa pipeline dei messaggi). Riconnessione automatica. Ritorna lo stop.
 *
 * `onCallSignal` riceve i wrap ephemeral kind:21059 (signaling NIP-AC), su una
 * REQ separata. Serve perché è l'UNICO percorso per cui una chiamata può
 * squillare dopo un risveglio da push: l'inbox li conserva poco più di un
 * minuto, il tempo che il device si svegli e riapra la connessione. Sui relay
 * pubblici, che non conservano nulla di ephemeral, quell'offer sarebbe già persa.
 */
export function subscribeInbox(
  pubkey: string,
  loginMethod: LoginMethod,
  onEvent: (e: Event) => void,
  onCallSignal?: (e: Event) => void,
  onCallHistory?: (e: Event) => void,
): () => void {
  const url = inboxRelayUrl(pubkey)
  if (!url) return () => {}
  const SUB = 'inbox'
  const SUB_CALLS = 'inbox-calls'
  const SUB_CALL_HISTORY = 'inbox-call-history'
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  let authed = false
  let hiddenAt = 0

  // Stato mostrato nella lista relay (RelayStatusBar / RelayManager). "connected"
  // significa AUTHENTICATO (non solo WS aperta): un inbox con AUTH fallita è inutile.
  const setStatus = useRelayStatusStore.getState().setStatus

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function detachAndClose(socket: WebSocket | null) {
    if (!socket) return
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    try {
      socket.close()
    } catch {
      /* già chiusa */
    }
  }

  function connect() {
    if (closed) return
    clearReconnectTimer()
    detachAndClose(ws)
    authed = false
    setStatus(url, 'connecting')
    console.debug('[inbox] connessione a', url)
    const socket = new WebSocket(url)
    ws = socket
    socket.onopen = () => console.debug('[inbox] WS aperta')
    socket.onmessage = async (ev) => {
      if (ws !== socket) return
      let msg: unknown
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '')
      } catch {
        return
      }
      if (!Array.isArray(msg)) return
      if (msg[0] === 'NOTICE' && authed && typeof msg[1] === 'string' && msg[1].startsWith('inbox-full:')) {
        useInboxStatusStore.getState().setFull(pubkey, true)
      } else if (msg[0] === 'NOTICE' && authed && typeof msg[1] === 'string' && msg[1].startsWith('inbox-space-available:')) {
        useInboxStatusStore.getState().setFull(pubkey, false)
      } else if (msg[0] === 'AUTH' && typeof msg[1] === 'string') {
        console.debug('[inbox] AUTH challenge ricevuta, firmo…')
        try {
          const auth = await signEventAny(
            { kind: 22242, content: '', created_at: Math.floor(Date.now() / 1000), tags: [['relay', url], ['challenge', msg[1]]] },
            loginMethod,
          )
          if (ws === socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(['AUTH', auth]))
          }
        } catch (e) {
          // Senza AUTH questa connessione e' inutile: il relay non manda nulla
          // e noi non possiamo chiedere niente. Lasciarla APERTA era il guasto:
          // niente `onclose`, quindi nessuna riconnessione e nessun rosso -
          // lo stato restava `connecting` per sempre. E la sfida NIP-42 arriva
          // una volta sola, all'apertura, quindi nemmeno sbloccando piu' tardi
          // succedeva niente: il lettore dell'inbox restava zitto fino al
          // reload successivo.
          //
          // Caso concreto (2026-09-12): dopo un reload la pagina si riapre con
          // la pubkey ma SENZA chiave, `subscribeInbox` parte subito e la firma
          // fallisce. Chiudendo, `onclose` programma il riaggancio fra 5s, e
          // appena la chiave c'e' l'AUTH riesce.
          console.warn('[inbox] AUTH non firmabile, richiudo per riprovare', e)
          try { socket.close() } catch { /* gia' chiusa */ }
        }
      } else if (msg[0] === 'OK' && msg[2] === true && !authed) {
        authed = true // auth riuscita → apri la richiesta dei propri gift wrap
        setStatus(url, 'connected')
        console.debug('[inbox] AUTH ok → REQ gift wrap')
        socket.send(JSON.stringify(['REQ', SUB, { kinds: [1059], '#p': [pubkey] }]))
        // REQ separata: i due flussi hanno destinazioni diverse e mescolarli
        // manderebbe il signaling nella pipeline dei messaggi, che proverebbe a
        // scartarlo come gift wrap malformato.
        if (onCallSignal) socket.send(JSON.stringify(['REQ', SUB_CALLS, { kinds: [21059], '#p': [pubkey] }]))
        if (onCallHistory) socket.send(JSON.stringify(['REQ', SUB_CALL_HISTORY, { kinds: [30078], authors: [pubkey], '#d': ['flectos/calls'], limit: 1 }]))
      } else if (msg[0] === 'EVENT' && msg[1] === SUB && msg[2]) {
        if (!isValidInboxEvent(msg[2], INBOX_EVENT_KINDS, { recipientPubkey: pubkey })) {
          console.warn('[inbox] EVENT su SUB rifiutato (kind/tag/firma non validi)')
          return
        }
        console.debug('[inbox] EVENT ricevuto', msg[2].id?.slice(0, 8))
        onEvent(msg[2])
      } else if (msg[0] === 'EVENT' && msg[1] === SUB_CALLS && msg[2]) {
        if (!isValidInboxEvent(msg[2], INBOX_CALL_SIGNAL_KINDS, { recipientPubkey: pubkey })) {
          console.warn('[inbox] EVENT su SUB_CALLS rifiutato (kind/tag/firma non validi)')
          return
        }
        onCallSignal?.(msg[2])
      } else if (msg[0] === 'EVENT' && msg[1] === SUB_CALL_HISTORY && msg[2]) {
        if (!isValidInboxEvent(msg[2], INBOX_CALL_HISTORY_KINDS, { authorPubkey: pubkey, dTag: 'flectos/calls' })) {
          console.warn('[inbox] EVENT su SUB_CALL_HISTORY rifiutato (kind/tag/autore/firma non validi)')
          return
        }
        onCallHistory?.(msg[2])
      } else if (msg[0] === 'CLOSED') {
        console.warn('[inbox] CLOSED', msg[2])
      }
    }
    socket.onclose = () => {
      if (!closed && ws === socket) {
        setStatus(url, 'error') // disconnesso: rosso finché non riconnette
        clearReconnectTimer()
        reconnectTimer = setTimeout(connect, 5000) // riconnessione
      }
    }
    socket.onerror = () => {
      try {
        socket.close()
      } catch {
        /* già chiuso */
      }
    }
  }

  // Su iOS Safari/PWA e browser mobili, andare in background congela la TCP
  // WebSocket in silenzio senza emettere `onclose`: al ritorno in primo piano
  // la socket dell'inbox restava "zombie" perdendo i kind:21059 bufferizzati
  // nei 75s per le chiamate in arrivo. Riconnettiamo subito su ritorno visibile
  // (dopo almeno 2s in background o se non autenticata) e su `online`.
  const onVisibilityChange = () => {
    if (closed) return
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    if (document.visibilityState !== 'visible') return
    const awayMs = hiddenAt > 0 ? Date.now() - hiddenAt : 0
    hiddenAt = 0
    const healthy = ws !== null && ws.readyState === WebSocket.OPEN && authed
    if (!healthy || awayMs >= 2_000) {
      console.debug('[inbox] ritorno in primo piano, riconnessione immediata')
      connect()
    }
  }
  const onOnline = () => {
    if (closed) return
    console.debug('[inbox] rete tornata online, riconnessione immediata')
    connect()
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
  }

  connect()
  return () => {
    closed = true
    clearReconnectTimer()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
    }
    useRelayStatusStore.getState().remove(url) // stop: niente voce stantia
    detachAndClose(ws)
    ws = null
  }
}
