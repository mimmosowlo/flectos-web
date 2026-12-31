// Stato UI della chiamata in corso e instradamento dei segnali NIP-AC.
//
// Divisione dei ruoli:
//   ChatLayout  → passa qui i kind:21059 grezzi, senza sapere cosa contengono
//   callStore   → decifra, filtra, decide se aprire una sessione, la instrada
//   CallSession → macchina a stati e WebRTC (lib/calls/callSession.ts)
//
// Non persistito: una chiamata non sopravvive a un reload della pagina, e
// salvare in localStorage con chi si sta parlando sarebbe un metadato in chiaro
// per nulla.

import { create } from 'zustand'
import type { Event } from 'nostr-tools'
import type { LoginMethod } from './authStore'
import { useSettingsStore } from './settingsStore'
import { useBlockStore } from './blockStore'
import { useContactsStore } from './contactsStore'
import { unwrapEphemeral } from '../lib/calls/ephemeralWrap'
import {
  parseSignal,
  buildReject,
  buildHangup,
  KIND_CALL_OFFER,
  KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP,
  KIND_CALL_REJECT,
  type CallSignal,
  type CallType,
} from '../lib/calls/nipAC'
import { createEphemeralWrap } from '../lib/calls/ephemeralWrap'
import { resolveIceServers } from '../lib/calls/iceServers'
import {
  CallSession,
  bufferCandidateGlobally,
  losesGlare,
  type CallState,
  type CallDirection,
  type CallEndInfo,
  type RelayStatus,
  type VideoState,
} from '../lib/calls/callSession'
import { buildCallRecord, outcomeFor, shouldSendMissedCallTrace } from '../lib/calls/callHistory'
import { upsertMergedCallRecord } from '../lib/db/database'
import { startRing, stopRing } from '../lib/calls/ringtone'
import { consumaSquillo, azzeraSquilli } from '../lib/calls/ringBudget'
import {
  showIncomingCallNotification,
  closeCallNotification,
  showMissedCallNotification,
} from '../lib/notifications/notificationManager'
import { useNicknameStore } from './nicknameStore'
import { useProfileStore } from './profileStore'
import { resolveDisplayName } from '../lib/displayName'
import { t } from '../i18n'
import { registraEsitoChiamata } from '../lib/metriche/raccolta'

/**
 * Nome del peer per suoneria e notifiche. Solo cache in memoria, nessun fetch:
 * andare a chiedere il profilo a un relay mentre squilla ritarderebbe lo squillo
 * e aprirebbe una connessione verso relay scelti da chi chiama. Senza cache
 * resta l'npub abbreviata, che è corretta e non spoofabile.
 */
function peerName(pubkey: string): string {
  return resolveDisplayName(
    useNicknameStore.getState().nicknames[pubkey],
    useProfileStore.getState().profiles[pubkey],
    pubkey,
  )
}

/** Il peer è in rubrica? Decide sia chi può farci squillare sia se instradare
 *  via relay in automatico. */
function inRubrica(selfPubkey: string, peerPubkey: string): boolean {
  return (useContactsStore.getState().contacts[selfPubkey] ?? []).includes(peerPubkey)
}

/**
 * Traccia della segnalazione, in console.
 *
 * Una chiamata che non aggancia lasciava dietro di sé esattamente nulla: ogni
 * scarto qui dentro è silenzioso di proposito, chiunque può spedirci wrap, e
 * un errore in UI per ognuno sarebbe rumore, ma il risultato era che "non è
 * mai arrivato" e "è arrivato e l'ho buttato" avevano lo stesso aspetto: la
 * ruota che gira. Mai contenuti, solo kind e identificatori troncati.
 */
function traccia(msg: string, ...extra: unknown[]): void {
  console.debug(`[chiamate] ${msg}`, ...extra)
}

/** Suoneria e notifica finiscono sempre insieme: un solo posto da chiamare. */
function silenzia(): void {
  stopRing()
  closeCallNotification()
}

/** Quanto resta visibile l'esito ("Chiamata terminata", "Rifiutata") prima di sparire. */
export const ENDED_NOTICE_MS = 4000

export interface CallEndedNotice {
  peerPubkey: string
  reason: CallEndInfo['reason']
  durationSec: number
}

interface CallConfig {
  selfPubkey: string
  loginMethod: LoginMethod
  publishSignal: (wrap: Event, peerPubkey: string) => Promise<void>
  /** Canale verso i propri altri dispositivi. Separato da publishSignal perché
   *  NON deve passare dal proprio inbox: vedi publishToOwnDevices. */
  publishToOwnDevices: (wrap: Event) => Promise<void>
  /**
   * Scalda la cache dei DM-relay del peer. Fire-and-forget: non si aspetta.
   *
   * publishCallSignal usa SOLO la cache, di proposito, una chiamata è viva, e
   * una scoperta che blocca l'invio la ucciderebbe. Ma quella cache la
   * riempiva soltanto l'invio di un DM, quindi chiamando qualcuno a cui non si
   * era ancora scritto restava vuota e il segnale partiva solo sui relay
   * generici. Fra quei relay c'era anche l'inbox del destinatario, che è
   * l'unico su cui è sempre in ascolto, e che tiene i 21059 per 75 secondi
   * apposta per far squillare un device che si sveglia dopo un push.
   *
   * Si scalda all'inizio della chiamata: lo squillo dura secondi, e la offer
   * parte comunque subito sui relay generici senza aspettare.
   */
  warmPeerRelays?: (peerPubkey: string) => void
  /** Invia una traccia cifrata offline (rumor kind:25056) quando il chiamante non riceve risposta. */
  publishMissedCallTrace?: (peerPubkey: string, callId: string, media: CallType, startedAt: number) => Promise<void>
  /** Notifica che un record chiamata è stato scritto nello storico locale (per sync NIP-78). */
  onCallRecorded?: () => void
}

interface CallStore {
  /** null quando non c'è nessuna chiamata: è la condizione di riposo. */
  session: CallSession | null
  status: CallState
  peerPubkey: string | null
  direction: CallDirection | null
  callType: CallType | null
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  micMuted: boolean
  /**
   * Chi manda video ADESSO. Sostituisce il vecchio `cameraOff`, che era un
   * booleano solo e non sapeva distinguere «non mando» da «non riceve
   * nessuno»: il layout e (su Android) l'uscita audio dipendono da entrambi.
   * `callType` resta accanto, ma dice soltanto come la chiamata è cominciata.
   */
  localVideo: boolean
  remoteVideo: boolean
  /** Fotocamera attiva ('user' frontale, 'environment' posteriore). */
  cameraFacing: 'user' | 'environment'
  /** Il tocco sul bottone fotocamera è in volo: il bottone si disabilita. */
  videoBusy: boolean
  /** Il media sta passando dal NOSTRO relay. */
  relayActive: boolean
  /** Il peer ha già ricevuto un candidate col nostro indirizzo. Separato da
   *  relayActive di proposito: vedi RelayStatus in lib/calls/callSession.ts. */
  addressExposed: boolean
  error: string | null
  endedNotice: CallEndedNotice | null
  /**
   * "Sempre relay" è acceso ma il relay non risponde: la chiamata (o la
   * risposta) è stata FERMATA prima di aprire qualunque connessione, e si
   * aspetta che l'utente scelga. Decisione D1 del 2026-12-05: per chi ha
   * chiesto di non mostrare MAI l'indirizzo, partire comunque in chiaro con un
   * avviso era una promessa tradita in silenzio.
   */
  relayBlocked: RelayBlocked | null

  configure: (config: CallConfig) => void
  startCall: (peerPubkey: string, callType: CallType, opts?: { allowDirect?: boolean }) => Promise<void>
  accept: (opts?: { allowDirect?: boolean }) => Promise<void>
  reject: () => Promise<void>
  hangup: () => Promise<void>
  toggleMic: () => void
  /** Accende o spegne la NOSTRA fotocamera a chiamata in corso, rinegoziando. */
  toggleCamera: () => Promise<void>
  /** Alterna fotocamera frontale e posteriore a chiamata video in corso. */
  switchCamera: () => Promise<void>
  dismissError: () => void
  /** "Chiama/Rispondi lo stesso": procede senza relay, l'indirizzo sarà visibile. */
  proceedWithoutRelay: () => Promise<void>
  /** "Annulla": in uscita non parte niente; in entrata si torna allo squillo. */
  dismissRelayBlocked: () => void
  /** Entry point dei kind:21059 in arrivo dai relay. Non lancia mai. */
  handleWrap: (wrap: Event) => Promise<void>
  /** Chiude tutto: logout, cambio identità, unmount del layout. */
  teardown: () => void
}

export type RelayBlocked =
  | { direction: 'out'; peerPubkey: string; callType: CallType }
  | { direction: 'in' }

let config: CallConfig | null = null
/** Timer del banner di esito, fuori dallo store: non è stato di rendering. */
let endedNoticeTimer: ReturnType<typeof setTimeout> | null = null
/** Inizio dello squillo, per lo storico: la sessione conosce solo la durata connessa. */
let startedAt = 0
/**
 * Call-id per cui SIAMO NOI ad aver annunciato "risposto qui".
 *
 * L'annuncio torna indietro dai relay anche a chi l'ha spedito, e in quel
 * momento la nostra sessione è ancora 'incoming' (l'annuncio parte prima di
 * getUserMedia, di proposito): senza questo, il device che risponde chiuderebbe
 * da solo la chiamata che sta accettando.
 */
let announcedByUs: string | null = null

/**
 * Call-id conclusi di recente, con la loro scadenza.
 *
 * La deduplica dei wrap è sull'id dell'EVENTO, non sulla chiamata: lo stesso
 * offer ripubblicato, da un relay lento, da un peer che ritenta, o da chi lo
 * ha catturato, è un evento nuovo e passava tutti i controlli. Risultato: una
 * chiamata appena rifiutata tornava a squillare, e l'utente doveva rifiutarla
 * di nuovo.
 *
 * La finestra copre quella di freschezza del wrap (60s): oltre, l'evento viene
 * già scartato da unwrapEphemeral.
 */
const CONCLUSE_TTL_MS = 90_000
const CONCLUSE_MAX = 32
const chiamateConcluse = new Map<string, number>()

const SEEN_INNER_TTL_MS = 90_000
const SEEN_INNER_MAX = 256
const seenInnerIds = new Map<string, number>()

function giaVistoInner(id: string, now = Date.now()): boolean {
  for (const [k, exp] of seenInnerIds) {
    if (exp <= now) seenInnerIds.delete(k)
  }
  const existing = seenInnerIds.get(id)
  if (existing !== undefined && existing > now) return true
  if (seenInnerIds.size >= SEEN_INNER_MAX) {
    const oldest = seenInnerIds.keys().next().value
    if (oldest !== undefined) seenInnerIds.delete(oldest)
  }
  seenInnerIds.set(id, now + SEEN_INNER_TTL_MS)
  return false
}

function segnaConclusa(callId: string, now = Date.now()): void {
  // Potatura prima dell'inserimento: la mappa non deve crescere con le
  // chiamate, e a questi numeri lo scorrimento non costa nulla.
  for (const [id, scade] of chiamateConcluse) {
    if (scade <= now) chiamateConcluse.delete(id)
  }
  if (chiamateConcluse.size >= CONCLUSE_MAX) {
    const piuVecchia = chiamateConcluse.keys().next().value
    if (piuVecchia !== undefined) chiamateConcluse.delete(piuVecchia)
  }
  chiamateConcluse.set(callId, now + CONCLUSE_TTL_MS)
}

function giaConclusa(callId: string, now = Date.now()): boolean {
  const scade = chiamateConcluse.get(callId)
  if (scade === undefined) return false
  if (scade <= now) {
    chiamateConcluse.delete(callId)
    return false
  }
  return true
}

const IDLE = {
  session: null,
  status: 'idle' as CallState,
  peerPubkey: null,
  direction: null,
  callType: null,
  localStream: null,
  remoteStream: null,
  micMuted: false,
  localVideo: false,
  remoteVideo: false,
  cameraFacing: 'user' as 'user' | 'environment',
  videoBusy: false,
  relayActive: false,
  addressExposed: false,
  relayBlocked: null as RelayBlocked | null,
}

export const useCallStore = create<CallStore>((set, get) => {
  /** Manda un 25054 "secco" a chi ci chiama mentre siamo già occupati. */
  async function rejectWithoutSession(peerPubkey: string, callId: string): Promise<void> {
    if (!config) return
    try {
      const wrap = await createEphemeralWrap(
        buildReject({ callId, recipientPubkey: peerPubkey }),
        peerPubkey,
        config.loginMethod,
      )
      await config.publishSignal(wrap, peerPubkey)
    } catch {
      // Il chiamante andrà comunque in timeout: non vale un errore in UI.
    }
  }

  /**
   * Dice ai PROPRI altri dispositivi che questa chiamata l'abbiamo presa noi,
   * così smettono di squillare invece di continuare per un minuto e registrare
   * una "persa" mentre stiamo parlando.
   *
   * È un 25053 con lo stesso call-id indirizzato alla nostra stessa pubkey.
   * Convenzione nostra, non della spec: NIP-AC descrive solo il dialogo con il
   * peer. Non aggiunge metadati per nessuno, il wrap parte da una chiave
   * effimera monouso, quindi il relay vede una busta anonima diretta a noi,
   * esattamente come le altre.
   */
  async function announceHandledElsewhere(callId: string): Promise<void> {
    if (!config) return
    announcedByUs = callId
    try {
      const wrap = await createEphemeralWrap(
        buildHangup({ callId, recipientPubkey: config.selfPubkey }),
        config.selfPubkey,
        config.loginMethod,
      )
      await config.publishToOwnDevices(wrap)
    } catch {
      // Nessuno lo aspetta: senza, gli altri device chiudono al timeout come prima.
    }
  }

  let avviando = false

  /**
   * Con "Sempre relay" o "Relay verso sconosciuti" (verso un peer non in rubrica),
   * ritorna la configurazione ICE da verificare E da usare per la chiamata;
   * undefined se il relay non è richiesto o l'utente ha confermato allowDirect (SEC-03).
   */
  async function iceDaVerificare(peerPubkey: string, allowDirect?: boolean) {
    if (allowDirect || !config) return undefined
    const s = useSettingsStore.getState()
    const isStranger = !peerPubkey || !inRubrica(config.selfPubkey, peerPubkey)
    const needsRelay = s.callsForceRelay || (s.callsRelayStrangers && isStranger)
    if (!needsRelay) return undefined
    // Se in cache c'e' solo un vecchio stun-only (es. rete appena tornata o piano
    // appena attivato), forza un nuovo controllo prima di bloccare la chiamata.
    return resolveIceServers(config.loginMethod, { retryIfNoRelay: true })
  }

  function sessionDeps(peerPubkey: string) {
    if (!config) throw new Error(t('errors.callStoreNotConfigured'))
    const cfg = config
    return {
      selfPubkey: cfg.selfPubkey,
      loginMethod: cfg.loginMethod,
      publishSignal: cfg.publishSignal,
      resolveIce: (opts?: { force?: boolean }) => resolveIceServers(cfg.loginMethod, opts),
      forceRelay: () => {
        const s = useSettingsStore.getState()
        if (s.callsForceRelay) return true
        // Verso chi non è in rubrica il relay si attiva da solo: e' l'unico
        // modo di proteggere un utente che non sa che chiamare qualcuno gli
        // rivela l'indirizzo di rete, e che non potrebbe rimediare dopo.
        return s.callsRelayStrangers && !inRubrica(cfg.selfPubkey, peerPubkey)
      },
    }
  }

  function sessionEvents(peerPubkey: string, direction: CallDirection) {
    return {
      onStateChange: (status: CallState) => {
        // Squilla solo mentre si squilla. 'connecting' arriva appena l'utente
        // accetta (o appena l'altro risponde): da lì in poi il silenzio è la
        // conferma che qualcosa è successo.
        if (status !== 'incoming' && status !== 'offering') silenzia()
        set({ status })
      },
      onLocalStream: (localStream: MediaStream) => set({ localStream }),
      // La decisione vera arriva dalla sessione, che sa anche se un TURN esiste.
      // Dedurla dalle impostazioni direbbe "indirizzo non rivelato" a un utente
      // senza relay disponibile, una promessa di privacy falsa.
      onRelayDecided: (s: RelayStatus) => set({ relayActive: s.relayed, addressExposed: s.addressExposed }),
      // Anche questo viene dalla sessione e non dalle impostazioni: il video è
      // unilaterale, e l'unico posto che sa chi sta mandando davvero è il
      // transceiver.
      onVideoStateChange: (v: VideoState) => set({ localVideo: v.local, remoteVideo: v.remote }),
      onRemoteStream: (remoteStream: MediaStream) => set({ remoteStream }),
      onError: (error: string) => set({ error }),
      onEnded: (info: CallEndInfo) => {
        silenzia()
        segnaConclusa(info.callId)
        if (info.reason === 'handled-elsewhere') {
          // Ha risposto un altro nostro dispositivo: qui non è successo niente.
          // Niente banner d'esito, niente notifica di persa, niente storico - 
          // la chiamata la registra il device che l'ha presa davvero.
          set({ ...IDLE, relayActive: false, addressExposed: false })
          return
        }
        const persa = direction === 'in' && outcomeFor(direction, info.reason, info.answered) === 'missed'

        set({ ...IDLE, relayActive: false, addressExposed: false, endedNotice: { peerPubkey, reason: info.reason, durationSec: info.durationSec } })

        if (endedNoticeTimer) clearTimeout(endedNoticeTimer)
        endedNoticeTimer = setTimeout(() => set({ endedNotice: null }), ENDED_NOTICE_MS)

        // Il callId arriva dentro info, non dallo stato: una sessione può
        // concludersi PRIMA di finire nello store (il primo publish fallisce
        // durante startOutgoing), e quella chiamata deve lasciare traccia comunque.
        const record = buildCallRecord({
          callId: info.callId,
          peerPubkey,
          direction,
          // Cosa è SUCCESSO, non come era intitolata: basta un istante di
          // video da una qualsiasi delle due parti e la riga in chat dice
          // videochiamata. `callType` direbbe solo com'è cominciata, e per
          // una chiamata passata al video a metà sarebbe una riga falsa.
          media: info.videoEverActive ? 'video' : 'voice',
          startedAt: startedAt || Math.floor(Date.now() / 1000),
          end: info,
        })
        // §5, metrica 5: l'esito si conta qui, dove il record esiste già — non
        // dentro `saveCallRecord`, che è il livello del database e non deve sapere
        // niente di metriche. Il conteggio è in memoria e non esce dal dispositivo.
        registraEsitoChiamata(record.outcome)
        // Lo storico è un di più: se IndexedDB rifiuta la scrittura non deve
        // sporcare la UI di una chiamata appena conclusa correttamente.
        void upsertMergedCallRecord(record)
          .then(() => { config?.onCallRecorded?.() })
          .catch(() => undefined)
        if (shouldSendMissedCallTrace(direction, info)) {
          void config?.publishMissedCallTrace?.(peerPubkey, record.callId, record.media, record.startedAt)?.catch(() => undefined)
        }

        // Chiamata persa: è l'unico esito su cui l'utente potrebbe voler agire,
        // e senza notifica non ne saprebbe mai nulla (nessuna traccia visibile
        // se la tab era in secondo piano).
        //
        // ULTIMA, e dentro un try. Stava sopra al reset dello stato, e su Chrome
        // Android `new Notification()` lancia "Illegal constructor": la chiamata
        // persa lasciava lo store fermo sulla chiamata finita e senza riga nello
        // storico. La causa è corretta in notificationManager, ma l'ordine qui
        // dev'essere tale che un canale accessorio non possa più fermare la
        // chiusura di una chiamata, qualunque cosa faccia.
        if (persa) {
          try {
            showMissedCallNotification(peerName(peerPubkey), peerPubkey)
          } catch {
            /* notifica non mostrata: la chiamata è comunque chiusa e registrata */
          }
        }
      },
    }
  }

  return {
    ...IDLE,
    error: null,
    endedNotice: null,

    configure: (next) => {
      config = next
      traccia(`store configurato per ${next.selfPubkey.slice(0, 8)} (${next.loginMethod})`)
    },

    startCall: async (peerPubkey, requestedType, opts) => {
      // Questi due casi uscivano in silenzio, e il silenzio era il guasto: il
      // pulsante di chiamata compare guardando solo `callsEnabled`, mentre
      // partire richiede anche che lo store sia stato configurato, cosa che
      // accade in un effetto che può uscire prima (chiave privata non ancora
      // pronta). Risultato: pulsante visibile, clic senza alcun effetto e
      // nessuna spiegazione, né per l'utente né nei log.
      if (!config) {
        traccia('startCall: store non configurato, chiamata non avviata')
        set({
          error:
            t('calls.notReady'),
        })
        return
      }
      if (get().session) {
        // Una sessione rimasta appesa zittiva ogni chiamata successiva senza
        // dire niente. Se c'è davvero una chiamata in corso la sua schermata è
        // già sullo schermo e l'utente non è qui; se non c'è, questo messaggio
        // è l'unico indizio che qualcosa è rimasto indietro.
        traccia(`startCall: c'e' gia' una sessione (stato ${get().status}), chiamata non avviata`)
        set({ error: t('calls.error.alreadyInCall') })
        return
      }
      // Un solo avvio alla volta: fra il clic e la sessione pronta ci sono il
      // controllo del relay e getUserMedia, e un doppio clic in quel tempo
      // apriva due chiamate verso la stessa persona.
      if (avviando) {
        traccia('startCall: un avvio è già in corso, ignorato')
        return
      }
      avviando = true
      try {
        // Il pulsante video non compare se le videochiamate sono spente, ma il
        // gate sta anche qui: e' lo stato delle impostazioni a decidere se la
        // fotocamera puo' essere richiesta, non la UI.
        const callType: CallType =
          requestedType === 'video' && useSettingsStore.getState().videoCallsEnabled ? 'video' : 'voice'
        const identita = config.selfPubkey
        const ice = await iceDaVerificare(peerPubkey, opts?.allowDirect)
        // Durante l'attesa può essere arrivata una chiamata, o l'utente può essere
        // uscito: si riparte solo se lo stato è ancora quello di prima. PRIMA del
        // dialogo sul relay, che altrimenti coprirebbe la chiamata in arrivo.
        if (config?.selfPubkey !== identita || get().session) {
          traccia('startCall: stato cambiato durante il controllo del relay, chiamata non avviata')
          return
        }
        if (ice && !ice.hasRelay) {
          traccia('startCall: policy relay attiva (sempre/sconosciuti) e relay assente, chiamata fermata')
          set({ relayBlocked: { direction: 'out', peerPubkey, callType } })
          return
        }
        set({ relayBlocked: null })
        startedAt = Math.floor(Date.now() / 1000)
        // Prima di tutto il resto: la scoperta gira mentre l'altro squilla, così
        // answer, candidate e hangup trovano la cache calda e passano anche
        // dall'inbox del peer.
        config.warmPeerRelays?.(peerPubkey)
        try {
          const session = await CallSession.startOutgoing(
            sessionDeps(peerPubkey),
            sessionEvents(peerPubkey, 'out'),
            peerPubkey,
            callType,
            ice,
          )
          set({
            session,
            peerPubkey,
            direction: 'out',
            callType,
            status: session.getState(),
          })
          startRing('outgoing')
        } catch (e) {
          // Il caso di gran lunga più frequente è il permesso microfono/fotocamera
          // negato: va detto, non ingoiato.
          silenzia()
          // `e.message` e non `String(e)`: quest'ultimo antepone "Error:" a un
          // testo che finisce sotto gli occhi dell'utente.
          set({ ...IDLE, error: t('calls.error.startFailed', { reason: e instanceof Error ? e.message : String(e) }) })
        }
      } finally {
        avviando = false
      }
    },

    accept: async (opts) => {
      const s = get().session
      if (!s) return
      // Prima di qualunque segnale: rispondere apre la connessione e da lì il
      // nostro indirizzo arriva a chi chiama. Lo squillo continua sotto il
      // dialogo, e Annulla ci riporta lì.
      const ice = await iceDaVerificare(get().peerPubkey ?? '', opts?.allowDirect)
      if (get().session !== s) return
      if (ice && !ice.hasRelay) {
        traccia('accept: policy relay attiva (sempre/sconosciuti) e relay assente, risposta fermata')
        set({ relayBlocked: { direction: 'in' } })
        return
      }
      set({ relayBlocked: null })
      // Prima si zittiscono gli altri device, poi si apre il microfono: al
      // contrario, il tempo di getUserMedia (e del permesso, se è la prima
      // volta) sarebbe tutto tempo in cui il telefono in tasca continua a
      // suonare. È fire-and-forget: se non parte, la chiamata si fa lo stesso.
      void announceHandledElsewhere(s.callId)
      // Rispondere azzera il budget di squilli di quella persona (F-20): una
      // chiamata accettata dice che e' la benvenuta, e il conto non deve
      // seguirla nella conversazione successiva.
      const chiamante = get().peerPubkey
      if (chiamante) azzeraSquilli(chiamante)
      // relayActive lo imposta la sessione via onRelayDecided, appena sa se un
      // TURN esiste davvero: qui non c'è niente da indovinare.
      await s.accept(ice)
    },

    reject: async () => {
      const s = get().session
      if (!s) return
      void announceHandledElsewhere(s.callId)
      await s.reject()
    },

    hangup: async () => {
      await get().session?.hangup()
    },

    toggleMic: () => {
      const { session, micMuted } = get()
      if (!session) return
      session.setMicMuted(!micMuted)
      set({ micMuted: !micMuted })
    },

    toggleCamera: async () => {
      const { session, localVideo, videoBusy } = get()
      if (!session || videoBusy) return
      // Il gate delle impostazioni vale anche qui, non solo sulla comparsa del
      // bottone: è lo stato delle impostazioni a decidere se la fotocamera può
      // essere richiesta, non la UI. Stessa regola già applicata a startCall.
      if (!localVideo && !useSettingsStore.getState().videoCallsEnabled) return
      // Lo stato NON si scrive qui: lo emette la sessione via
      // onVideoStateChange, e solo quando la fotocamera si è aperta davvero.
      // Scriverlo in anticipo mostrerebbe "video attivo" anche con il permesso
      // negato, la stessa specie di bugia dell'indicatore di relay.
      set({ videoBusy: true })
      try {
        await session.setLocalVideo(!localVideo)
        if (localVideo) set({ cameraFacing: 'user' })
      } finally {
        set({ videoBusy: false })
      }
    },

    switchCamera: async () => {
      const { session, localVideo, videoBusy } = get()
      if (!session || !localVideo || videoBusy) return
      set({ videoBusy: true })
      try {
        const next = await session.switchCamera()
        if (next) set({ cameraFacing: next })
      } finally {
        set({ videoBusy: false })
      }
    },

    dismissError: () => set({ error: null }),

    proceedWithoutRelay: async () => {
      const blocked = get().relayBlocked
      if (!blocked) return
      set({ relayBlocked: null })
      if (blocked.direction === 'out') await get().startCall(blocked.peerPubkey, blocked.callType, { allowDirect: true })
      else await get().accept({ allowDirect: true })
    },

    dismissRelayBlocked: () => set({ relayBlocked: null }),

    handleWrap: async (wrap) => {
      traccia('wrap 21059 ricevuto', wrap.id.slice(0, 8))
      if (!config) {
        traccia('scartato: store non configurato')
        return
      }

      // Chiamate spente: si ignora e basta. NON si manda un reject, un 25054
      // confermerebbe al mittente che siamo online, che è proprio l'informazione
      // che spegnere le chiamate deve negare.
      if (!useSettingsStore.getState().callsEnabled) {
        traccia('scartato: chiamate disattivate')
        return
      }

      let signal: CallSignal
      let innerId = ''
      try {
        const inner = await unwrapEphemeral(wrap, config.loginMethod)
        innerId = inner.id
        signal = parseSignal(inner, config.selfPubkey)
      } catch (e) {
        // Wrap non nostro, malformato, scaduto o firmato male: chiunque può
        // spedircene, quindi è normale amministrazione e non un errore da mostrare.
        traccia('scartato in apertura o validazione:', e)
        return
      }
      if (innerId && giaVistoInner(innerId)) {
        traccia('scartato: evento interno duplicato')
        return
      }
      traccia(
        `segnale kind=${signal.kind} call=${signal.callId.slice(0, 8)} da ${signal.senderPubkey.slice(0, 8)}`,
      )

      // Segnale firmato da NOI: è l'avviso "ho risposto da un altro dispositivo".
      // Va prima dei filtri su chi può chiamarci, perché nella nostra rubrica non
      // ci siamo, "solo contatti" lo scarterebbe.
      if (signal.senderPubkey === config.selfPubkey) {
        handleOwnDeviceSignal(signal)
        return
      }

      const current = get().session

      // Segnale della chiamata in corso: instradamento diretto, PRIMA dei filtri
      // qui sotto.
      //
      // L'ordine non è un dettaglio, era il guasto. "Solo contatti" e la lista
      // dei bloccati decidono se accettare una chiamata da uno SCONOSCIUTO:
      // rispondono alla domanda "questa persona può farmi squillare il
      // telefono?". Applicarli anche ai segnali di una chiamata che esiste già
      // rispondeva a una domanda diversa e sbagliata, e la risposta era no.
      //
      // Chiamavamo qualcuno fuori dalla nostra rubrica (che è il DEFAULT: le
      // chiamate nascono su "solo contatti"), l'altro rispondeva, e il suo 25051
      // veniva scartato qui. Chi chiamava continuava a squillare all'infinito,
      // chi rispondeva restava su "connessione" per sempre. Stessa fine per i
      // suoi candidate e per il suo hangup.
      //
      // Non allarga niente: si passa solo se il call-id coincide con quello
      // della sessione viva E il mittente è esattamente il peer con cui la
      // stiamo già facendo. Il call-id lo conoscono solo noi due, e il peer è
      // già fissato. Uno sconosciuto non ha nessuna nuova strada per entrare.
      if (current && signal.callId === current.callId && signal.senderPubkey === current.peerPubkey) {
        traccia(`instradato alla sessione in corso, stato ${get().status}`)
        await current.handleSignal(signal)
        return
      }
      if (current) {
        traccia(
          `NON e' della sessione in corso (nostra call=${current.callId.slice(0, 8)} peer=${current.peerPubkey.slice(0, 8)})`,
        )
      }

      if (useBlockStore.getState().isBlocked(config.selfPubkey, signal.senderPubkey)) {
        traccia('scartato: mittente bloccato')
        return
      }

      // Solo dalla rubrica: si ignora in silenzio, come per le chiamate spente.
      // Un reject direbbe a uno sconosciuto che siamo online, che è esattamente
      // l'informazione che questo filtro esiste per negare.
      if (
        useSettingsStore.getState().callsAllowFrom === 'contacts' &&
        !inRubrica(config.selfPubkey, signal.senderPubkey)
      ) {
        traccia('scartato: "solo contatti" e il mittente non e\' in rubrica')
        return
      }

      if (signal.kind === KIND_CALL_OFFER) {
        await handleForeignOffer(signal, current)
        return
      }

      // Candidate di una chiamata che non ha ancora una PeerConnection: è il caso
      // NORMALE mentre squilla, non un'anomalia. Si accumulano nel buffer globale
      // e verranno applicati all'accept.
      if (signal.kind === KIND_CALL_CANDIDATE) bufferCandidateGlobally(signal)

      // Chiusura ORFANA: un hangup o un reject per una chiamata che qui non
      // esiste ancora. Non è spazzatura, è una corsa, la decifratura è
      // asincrona, e se l'annullamento finisce di decifrarsi PRIMA dell'offer
      // che lo precede trova `session` ancora null. Scartarlo lasciava l'offer,
      // in arrivo un istante dopo, a creare una sessione che nessuno avrebbe
      // più cancellato: sessanta secondi di squillo fantasma, e il sintomo lo
      // vede l'altro, non noi.
      //
      // Si riusa lo stesso registro del replay: handleForeignOffer lo consulta
      // già, quindi l'offer in ritardo verrà ignorato.
      if (signal.kind === KIND_CALL_HANGUP || signal.kind === KIND_CALL_REJECT) {
        segnaConclusa(signal.callId)
      }
      // Ogni altro kind fuori contesto (hangup di una chiamata già chiusa, answer
      // duplicato) non ha destinatario: si scarta.
    },

    teardown: () => {
      silenzia()
      const s = get().session
      if (s) {
        // Saluta il peer PRIMA di chiudere: `end()` spegne solo le nostre
        // tracce, e all'altro capo non arriva niente. Senza questo invio resta
        // fino a ICE_DISCONNECT_GRACE_MS col microfono aperto verso una pagina
        // che non c'e' piu', senza sapere che la chiamata e' finita.
        //
        // Il wrap e' gia' pronto (vedi CallSession.takeArmedHangup): qui non si
        // attende nulla, si consegna al socket gia' aperto. Non si usa
        // `hangup()` di proposito, cifrarlo e pubblicarlo adesso richiede due
        // await, e quando questo teardown arriva da `pagehide` la pagina muore
        // prima del primo.
        const saluto = s.takeArmedHangup()
        const canale = config?.publishSignal
        if (saluto && canale) {
          void canale(saluto, s.peerPubkey).catch(() => {
            // Nessun relay raggiungibile: resta il timeout ICE del peer.
          })
        }
        s.end('hangup-local')
      }
      if (endedNoticeTimer) clearTimeout(endedNoticeTimer)
      endedNoticeTimer = null
      announcedByUs = null
      chiamateConcluse.clear()
      seenInnerIds.clear()
      config = null
      set({ ...IDLE, error: null, endedNotice: null })
    },
  }

  /**
   * Segnale che arriva da un nostro altro dispositivo. Può fare UNA cosa sola:
   * far smettere di squillare una chiamata che sta squillando qui.
   *
   * Deliberatamente stretto. Un evento firmato dalla nostra chiave non può
   * essere fabbricato da estranei, ma può tornare indietro dai relay, essere
   * ritrasmesso da due relay diversi, o riferirsi a una chiamata già conclusa:
   * limitare l'effetto alla sola chiusura di uno squillo in corso rende
   * innocuo ognuno di quei casi.
   */
  function handleOwnDeviceSignal(signal: CallSignal): void {
    // L'annuncio che abbiamo spedito noi torna indietro: ignorarlo, o il device
    // che sta rispondendo chiuderebbe la propria chiamata.
    if (signal.callId === announcedByUs) return
    if (signal.kind !== KIND_CALL_HANGUP && signal.kind !== KIND_CALL_REJECT) return
    const s = get().session
    if (!s || s.callId !== signal.callId || s.getState() !== 'incoming') return
    s.end('handled-elsewhere')
  }

  /** Offer che non appartiene alla sessione corrente: nuova chiamata, occupato, o glare. */
  async function handleForeignOffer(signal: CallSignal, current: CallSession | null): Promise<void> {
    // Offer di una chiamata già conclusa: si ignora in silenzio. Non è un
    // rifiuto, chi l'ha mandata la prima volta ha già avuto la sua risposta,
    // e un secondo 25054 direbbe solo che siamo ancora qui.
    if (giaConclusa(signal.callId)) return

    if (!current) {
      // F-20, budget di squilli per chiamante.
      //
      // Non c'era alcun limite: bastava richiamare con un callId nuovo per far
      // ripartire suoneria e notifica, all'infinito. `callsAllowFrom: 'contacts'`
      // non protegge da questo, perche' chi molesta di solito e' gia' in rubrica.
      //
      // Oltre il budget si ignora in SILENZIO: niente squillo, niente notifica e
      // soprattutto nessun 25054 di rifiuto, che direbbe a chi chiama "il suo
      // telefono e' acceso", trasformando il limite in un oracolo di presenza.
      if (!consumaSquillo(signal.senderPubkey)) {
        console.debug('[calls] squillo soppresso: budget esaurito per', signal.senderPubkey.slice(0, 8))
        return
      }
      startedAt = Math.floor(Date.now() / 1000)
      // Vale anche per chi riceve: la answer e i nostri candidate devono poter
      // passare dall'inbox di chi ci ha chiamato, non solo dai relay generici.
      config?.warmPeerRelays?.(signal.senderPubkey)
      // Videochiamata in arrivo con il video spento in Impostazioni: si risponde
      // come chiamata vocale invece di rifiutare. Rifiutare punirebbe chi chiama
      // per una preferenza nostra; cosi' la chiamata si fa, la fotocamera non
      // viene mai richiesta e il video remoto non viene mostrato.
      const callType: CallType =
        signal.callType === 'video' && useSettingsStore.getState().videoCallsEnabled ? 'video' : 'voice'
      const session = CallSession.fromIncomingOffer(
        sessionDeps(signal.senderPubkey),
        sessionEvents(signal.senderPubkey, 'in'),
        signal,
      )
      set({
        session,
        peerPubkey: signal.senderPubkey,
        direction: 'in',
        callType,
        status: session.getState(),
      })
      startRing('incoming')
      // Dentro un try per lo stesso motivo della notifica di persa: la sessione
      // è già in piedi e sta squillando, e un canale accessorio che fallisce non
      // deve propagare l'errore su per handleWrap.
      try {
        showIncomingCallNotification(peerName(signal.senderPubkey), callType === 'video')
      } catch {
        /* notifica non mostrata: la suoneria e il modale ci sono comunque */
      }
      return
    }

    // Offer incrociate con lo STESSO peer mentre stavamo chiamando lui: è il
    // glare. Vince la pubkey più alta. Perdendo, la nostra chiamata si chiude e
    // si accetta la sua come entrante; vincendo, la sua si rifiuta e la nostra
    // prosegue, sarà lui a fare lo stesso ragionamento al contrario.
    const stessoPeer = signal.senderPubkey === current.peerPubkey
    const stavamoChiamando = current.getState() === 'offering'
    if (stessoPeer && stavamoChiamando && losesGlare(config!.selfPubkey, signal.senderPubkey)) {
      current.end('glare-lost')
      await handleForeignOffer(signal, null)
      return
    }

    // Occupato con un'altra chiamata: rifiuto esplicito. Qui il 25054 è corretto - 
    // l'utente ha già una chiamata in corso, quindi il fatto di essere online non
    // è un'informazione che stiamo proteggendo.
    await rejectWithoutSession(signal.senderPubkey, signal.callId)
  }
})
