// Macchina a stati di una chiamata NIP-AC 1:1 e ponte verso WebRTC.
//
// Gli stati seguono quelli della spec, così i test vector S* sono mappabili uno a
// uno: Idle, Offering, IncomingCall, Connecting, Connected, Ended.
//
// Tre invarianti che il resto del codice non deve poter violare:
//
// 1. NESSUNA PeerConnection e NESSUN getUserMedia prima che l'utente accetti.
//    Un ICE candidate contiene IP e porta, e NIP-AC non prevede offuscazione: se
//    il client del chiamato iniziasse a raccogliere candidate al primo squillo,
//    chiunque conosca un npub potrebbe geolocalizzarlo chiamando e riagganciando
//    subito. Il chiamante il proprio IP lo espone per forza (deve pur mandare
//    l'offer) e la UI glielo deve dire; il chiamato no, e infatti non lo fa.
// 2. I candidate ricevuti si accumulano in due buffer distinti, come impone la
//    spec: uno GLOBALE per gli eventi arrivati quando la PeerConnection non
//    esiste ancora (è il caso normale mentre si squilla), e uno PER SESSIONE per
//    quelli arrivati dopo la creazione ma prima di setRemoteDescription.
// 3. Le offer simultanee (glare) si risolvono col confronto di pubkey: vince la
//    più ALTA. Chi perde fa setLocalDescription({type:'rollback'}) e accetta
//    l'offer dell'altro. Sotto, "polite" = quello con la pubkey più bassa.

import type { Event, EventTemplate } from 'nostr-tools'
import type { LoginMethod } from '../../store/authStore'
import { createEphemeralWrap } from './ephemeralWrap'
import { isRemoteLogin } from '../nostr/remoteSigner'
import { withoutRelay, withStunRung, STUN_LADDER, type IceConfig } from './iceServers'
import {
  buildOffer,
  buildAnswer,
  buildCandidate,
  buildHangup,
  buildReject,
  buildRenegotiate,
  newCallId,
  KIND_CALL_OFFER,
  KIND_CALL_ANSWER,
  KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP,
  KIND_CALL_REJECT,
  KIND_CALL_RENEGOTIATE,
  type CallSignal,
  type CallType,
} from './nipAC'
import { t, type TranslationKey } from '../../i18n'

// La spec suggerisce 60s, sia per chi chiama sia per chi squilla.
export const RING_TIMEOUT_MS = 60_000
// Una disconnessione ICE spesso rientra da sola (cambio rete, Wi-Fi→dati): si
// aspetta prima di dichiarare fallita la chiamata.
/** Quanto si aspetta su ICE 'disconnected' prima di tentare un ICE restart. */
export const ICE_DISCONNECT_RECOVERY_MS = 3_000
/** Quanto si aspetta in totale su ICE 'disconnected' prima di dichiarare caduta la chiamata. */
export const ICE_DISCONNECT_GRACE_MS = 18_000
/** Intervallo minimo fra due ICE restart automatici su chiamate lunghe (anti-loop). */
export const ICE_RECOVERY_COOLDOWN_MS = 15_000
/** Attesa prima di ritentare un rinnovo proattivo TURN fallito in modo transitorio. */
const TURN_RENEW_RETRY_MS = 30_000

/**
 * Ogni quanto si rigenera il 25053 tenuto pronto per una chiusura improvvisa.
 *
 * Serve perche' l'evento porta un `created_at`: uno preparato all'inizio di una
 * telefonata di mezz'ora arriverebbe ai relay vecchio di mezz'ora, e chi filtra
 * per freschezza lo scarterebbe, proprio nel momento in cui e' l'unico modo di
 * avvisare il peer. Un wrap al minuto e' irrilevante a fianco del traffico di
 * una chiamata.
 */
export const HANGUP_REARM_MS = 60_000

// Da 'connecting', quanto si aspetta prima di concludere che il percorso diretto
// non arriverà e di passare al relay. NON ci si può affidare al solo stato
// 'failed' di ICE: per spec un transport resta in 'checking' finché il peer non
// ha segnalato la fine dei candidate, quindi un segnale perso per strada, o un
// peer con un client più vecchio, lascerebbe la chiamata appesa a "connessione"
// senza nessuna scadenza. Era esattamente il sintomo osservato.
// 8s: una coppia che si aggancia in diretta ci mette 1-3s, quindi a 8 il
// percorso diretto è quasi certamente morto e aspettare oltre è solo schermo
// nero. Il prezzo è che un ICE restart butta via i controlli in corso, quindi
// una rete molto lenta che ce l'avrebbe fatta al decimo secondo viene
// interrotta, ma quel caso finisce comunque col relay, non con un fallimento.
export const CONNECT_RECOVERY_MS = 8_000
// Dopo il tentativo col relay, quanto ancora prima di arrendersi.
export const CONNECT_GIVEUP_MS = 25_000
// Quando il recupero ha finito di raccogliere e NON è uscito nemmeno un
// candidate con indirizzo pubblico — niente srflx, niente relay — non c'è più
// niente da aspettare: il peer non ha un solo posto dove risponderci, a meno che
// non sia sulla nostra stessa LAN. Non si chiude all'istante proprio per quel
// caso: i candidate del restart devono ancora fare il giro dei relay Nostr, e
// una coppia host-host si aggancia subito dopo. Oltre, è solo schermo fermo.
export const CONNECT_NO_PATH_GIVEUP_MS = 6_000
/**
 * Quanto si aspetta un srflx prima di passare al gradino STUN successivo.
 *
 * Uno STUN che risponde lo fa in poche decine di millisecondi (misurato: 65 ms
 * verso Cloudflare da rete domestica); tre secondi sono già una rete pessima.
 * Uno che NON risponde ci mette 39,5 secondi a dirlo — è la ritrasmissione
 * completa di RFC 5389 — quindi non si può aspettare la fine della raccolta per
 * accorgersene: a quel punto la chiamata è morta da un pezzo. Questa è la
 * scadenza che rende la scala utilizzabile.
 */
export const STUN_ESCALATION_MS = 3_000
// Ogni quanto si ricontrolla che l'indicatore di relay dica ancora il vero.
// ICE può cambiare la coppia selezionata in qualsiasi momento della chiamata.
export const RELAY_WATCH_MS = 5_000
// Fine della raccolta ICE, nella forma prevista dalla spec (candidate vuoto).
const END_OF_CANDIDATES: RTCIceCandidateInit = { candidate: '', sdpMid: null, sdpMLineIndex: null }

/**
 * Il tipo di un candidate (host/srflx/prflx/relay), o `null` se non si riesce a
 * stabilirlo.
 *
 * `RTCIceCandidate.type` è la strada buona, ma si legge anche dalla riga SDP:
 * serve ai browser più vecchi che il campo non lo espongono, e soprattutto
 * distingue "non è di quel tipo" da "non lo so". La differenza conta: tutto
 * quello che sta a valle — l'indicatore di indirizzo esposto e la diagnosi di
 * rete — deve tacere quando non sa, non indovinare.
 */
function candidateType(c: RTCIceCandidate | RTCIceCandidateInit): string | null {
  const dichiarato = (c as RTCIceCandidate).type
  if (dichiarato) return dichiarato
  return /\btyp ([a-z]+)/.exec(c.candidate ?? '')?.[1] ?? null
}

export type CallState = 'idle' | 'offering' | 'incoming' | 'connecting' | 'connected' | 'ended'
export type CallDirection = 'in' | 'out'

/**
 * Cosa sa il peer del nostro indirizzo di rete, e da dove passa il media.
 *
 * SONO DUE FATTI DIVERSI, e trattarli come uno solo ha prodotto la bugia
 * peggiore che questa UI potesse dire. Con `iceTransportPolicy: 'all'` il
 * browser raccoglie candidate host e srflx e noi li spediamo TUTTI al peer: da
 * quel momento il peer conosce il nostro indirizzo, qualunque coppia ICE
 * finisca poi per trasportare il media. Se dopo un fallimento si ripiega sul
 * relay, il media passa di lì, ma l'indirizzo è uscito da un pezzo.
 *
 * Quindi "instradata via relay" NON implica "indirizzo non rivelato". L'unico
 * caso in cui la seconda è vera è la policy `'relay'` fin dall'inizio, dove
 * candidate con IP non vengono proprio generati.
 */
export interface RelayStatus {
  /** Il media sta passando dal NOSTRO relay. */
  relayed: boolean
  /** È già uscito almeno un candidate che porta con sé il nostro indirizzo. */
  addressExposed: boolean
}

/**
 * Chi sta mandando video, in questo momento.
 *
 * DUE fatti separati, per la stessa ragione di [RelayStatus]: il video è
 * unilaterale. La spec NIP-AC non ha modo di chiedere «passiamo al video» - 
 * `call-type` sta solo sul 25050, quindi chi accende la fotocamera accende
 * SOLO la propria, e il peer riceve senza che nulla di suo si attivi. Fondere
 * i due fatti in un `callType` solo significherebbe non poter distinguere «sto
 * mandando» da «sto ricevendo», che è esattamente la differenza da cui dipende
 * il layout e, su Android, l'uscita audio.
 */
export interface VideoState {
  /** Stiamo inviando video. */
  local: boolean
  /** Stiamo ricevendo video vivo dal peer. */
  remote: boolean
}

export type CallEndReason =
  | 'hangup-local'
  | 'hangup-remote'
  | 'rejected-local'
  | 'rejected-remote'
  | 'timeout'
  | 'failed'
  | 'glare-lost'
  /** Un nostro altro dispositivo ha già risposto o rifiutato: qui non è successo
   *  niente da raccontare. Non è una persa, e non va nello storico, la chiamata
   *  la sta registrando il device che l'ha presa. */
  | 'handled-elsewhere'

export interface CallEndInfo {
  /** Portato qui dentro perché una sessione può concludersi PRIMA di essere
   *  registrata dal chiamante (es. il primo publish fallisce durante
   *  startOutgoing): chi salva lo storico non può contare di averne il riferimento. */
  callId: string
  reason: CallEndReason
  /** 0 se non ha mai raggiunto lo stato connected. */
  durationSec: number
  /** Il media è passato dal TURN (o è stato forzato a passarci). */
  relayUsed: boolean
  /**
   * Il peer ha ricevuto almeno un candidate col nostro indirizzo.
   *
   * Separato da relayUsed di proposito, come ovunque: passare dal TURN non
   * significa essere rimasti nascosti. Con politica 'all' i candidate diretti
   * partono comunque durante la negoziazione, e se poi ICE sceglie la coppia
   * relay il media è instradato ma l'indirizzo è già uscito. Senza questo campo
   * lo storico non poteva distinguere i due casi, e infatti ne affermava uno
   * falso.
   */
  addressExposed: boolean
  answered: boolean
  /**
   * C'è stato del video, da una parte o dall'altra, anche per un istante solo.
   *
   * Non è `callType`: quello dice come la chiamata è COMINCIATA, ed è il valore
   * che va nel tag `call-type` del 25050. Lo storico deve invece descrivere
   * cosa è successo, dire "Chiamata" per una sessione passata in
   * videochiamata sarebbe la stessa specie di errore dell'indicatore di relay
   * che affermava il falso.
   */
  videoEverActive: boolean
}

export interface CallSessionEvents {
  onStateChange?: (state: CallState) => void
  onLocalStream?: (stream: MediaStream) => void
  onRemoteStream?: (stream: MediaStream) => void
  onEnded?: (info: CallEndInfo) => void
  /**
   * Stato reale della privacy di rete. Vedi [RelayStatus]: sono DUE fatti
   * distinti, e confonderli è già costato una promessa falsa in UI.
   */
  onRelayDecided?: (status: RelayStatus) => void
  /**
   * Chi manda video è cambiato: la fotocamera si è accesa o spenta, di qua o di
   * là. Da qui dipendono il layout e, su Android, l'uscita audio.
   */
  onVideoStateChange?: (state: VideoState) => void
  /** Guasti locali (permessi negati, TURN irraggiungibile, SDP rifiutato). */
  onError?: (message: string) => void
}

export interface CallSessionDeps {
  selfPubkey: string
  loginMethod: LoginMethod
  publishSignal: (wrap: Event, peerPubkey: string) => Promise<void>
  resolveIce: (opts?: { force?: boolean }) => Promise<IceConfig>
  /** Stato del toggle "sempre relay" al momento della chiamata. */
  forceRelay: () => boolean
  // Iniettabili per i test: in produzione restano i default del browser.
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  wrapSignal?: (
    template: EventTemplate,
    recipientPubkey: string,
    loginMethod: LoginMethod,
  ) => Promise<Event>
  now?: () => number
}

// ── Buffer globale dei candidate ─────────────────────────────────────────────
//
// Riceve i 25052 che arrivano quando per quel mittente non esiste ancora una
// PeerConnection, cioè per tutta la durata dello squillo, che è la norma e non
// un caso limite. Cap e TTL non sono cosmetici: chiunque conosca la nostra pubkey
// può spedirci candidate senza che ci sia alcuna chiamata, e un buffer illimitato
// sarebbe un modo gratuito di farci crescere la memoria.

const GLOBAL_BUFFER_MAX_PER_CALL = 64
const GLOBAL_BUFFER_TTL_MS = 90_000
/**
 * Quante chiamate distinte si accettano in attesa, in tutto.
 *
 * Il tetto per-chiamata da solo non bastava: era per chiave
 * `mittente:call-id`, e il call-id lo sceglie chi manda. Bastava variarlo a
 * ogni evento per creare chiavi nuove all'infinito, 64 candidate ciascuna,
 * tenute 90 secondi, e la memoria cresceva quanto il ritmo degli invii.
 *
 * Sedici squilli contemporanei da mittenti diversi non esistono nell'uso
 * reale; oltre, si scartano i più vecchi. Tenere basso questo numero rende
 * anche irrilevante il costo della potatura, che scorre la mappa intera.
 */
const GLOBAL_BUFFER_MAX_CALLS = 16
/**
 * Tetto ai candidate accumulati per la chiamata che sta squillando QUI.
 *
 * Mancava del tutto, ed è il percorso davvero caldo: dopo l'accept i candidate
 * del peer entrano in questa coda finché non c'è la remoteDescription.
 */
const SESSION_BUFFER_MAX = 128

interface BufferedCandidates {
  candidates: RTCIceCandidateInit[]
  updatedAt: number
}

const globalCandidateBuffer = new Map<string, BufferedCandidates>()

const bufferKey = (senderPubkey: string, callId: string) => `${senderPubkey}:${callId}`

function pruneGlobalBuffer(now: number): void {
  for (const [key, entry] of globalCandidateBuffer) {
    if (now - entry.updatedAt > GLOBAL_BUFFER_TTL_MS) globalCandidateBuffer.delete(key)
  }
}

/** Accumula un candidate per una chiamata che non ha ancora una PeerConnection. */
export function bufferCandidateGlobally(
  signal: CallSignal,
  now: number = Date.now(),
): void {
  if (!signal.candidate) return
  pruneGlobalBuffer(now)
  const key = bufferKey(signal.senderPubkey, signal.callId)
  const entry = globalCandidateBuffer.get(key)

  if (!entry) {
    // Chiave nuova: se siamo al tetto si sacrifica la più vecchia. Una Map
    // conserva l'ordine di inserimento, e le voci vengono reinserite a ogni
    // aggiornamento (sotto), quindi la prima è davvero la meno recente.
    if (globalCandidateBuffer.size >= GLOBAL_BUFFER_MAX_CALLS) {
      const piuVecchia = globalCandidateBuffer.keys().next().value
      if (piuVecchia !== undefined) globalCandidateBuffer.delete(piuVecchia)
    }
    globalCandidateBuffer.set(key, { candidates: [signal.candidate], updatedAt: now })
    return
  }

  if (entry.candidates.length < GLOBAL_BUFFER_MAX_PER_CALL) entry.candidates.push(signal.candidate)
  entry.updatedAt = now
  // Reinserimento: sposta la voce in coda all'ordine della Map, così
  // l'eviction sopra colpisce la meno usata di recente e non la prima nata.
  globalCandidateBuffer.delete(key)
  globalCandidateBuffer.set(key, entry)
}

/** Svuota e restituisce i candidate accumulati per quella chiamata. */
export function takeGlobalCandidates(
  senderPubkey: string,
  callId: string,
): RTCIceCandidateInit[] {
  const key = bufferKey(senderPubkey, callId)
  const entry = globalCandidateBuffer.get(key)
  globalCandidateBuffer.delete(key)
  return entry?.candidates ?? []
}

/** Solo per i test: azzera lo stato di modulo. */
export function resetGlobalCandidateBuffer(): void {
  globalCandidateBuffer.clear()
}

// ── Glare ────────────────────────────────────────────────────────────────────

/**
 * Vero se, a offer incrociate, tocca a NOI cedere. Spec: vince la pubkey più
 * alta, chi ha la più bassa fa rollback e accetta l'offer dell'altro.
 *
 * Puro ed esportato: la decisione serve anche al livello sopra (due chiamate
 * distinte con call-id diversi verso lo stesso peer), dove non esiste ancora una
 * PeerConnection su cui fare rollback.
 */
export function losesGlare(selfPubkey: string, peerPubkey: string): boolean {
  return selfPubkey < peerPubkey
}

/**
 * Traduce un errore di getUserMedia in una frase che dice anche COSA FARE.
 *
 * Il nome dell'eccezione è standardizzato, il testo no: si guarda quello.
 * `a` e `il` nominano i dispositivi coinvolti ("al microfono" / "il
 * microfono"), `rimedio` chiude il caso del permesso negato, e non è lo
 * stesso per tutti i chiamanti: all'avvio si può dire "ricarica la pagina",
 * a chiamata in corso quel consiglio la butterebbe giù.
 *
 * Torna null per gli errori che non sappiamo tradurre: quelli restano tali e
 * quali, senza essere travestiti da diagnosi che non abbiamo.
 */
export function mediaErrorMessage(
  e: unknown,
  opts: { a: TranslationKey; il: TranslationKey; rimedio: TranslationKey },
): string | null {
  const nome = e instanceof DOMException ? e.name : ''
  if (nome === 'NotAllowedError' || nome === 'SecurityError') {
    return t('calls.media.denied', { device: t(opts.a), remedy: t(opts.rimedio) })
  }
  if (nome === 'NotFoundError' || nome === 'OverconstrainedError') {
    return t('calls.media.missing', { device: t(opts.il) })
  }
  if (nome === 'NotReadableError') {
    return t('calls.media.busy', { device: t(opts.il) })
  }
  return null
}

/** Rimedio per il permesso negato PRIMA che la chiamata esista. */
const RIMEDIO_AVVIO: TranslationKey = 'calls.media.remedyStart'
/** Rimedio a chiamata in corso: ricaricare la butterebbe giù. */
const RIMEDIO_IN_CHIAMATA: TranslationKey = 'calls.media.remedyInCall'

/**
 * Quanto insistere per riprendere il microfono, e con che cadenza.
 *
 * Un tentativo solo non basta: il microfono può essere occupato da un'altra app
 * per qualche secondo (una notifica vocale, un assistente), e rinunciare al primo
 * rifiuto lascerebbe la chiamata muta per sempre. Un numero finito di tentativi,
 * però, non può degenerare in un ciclo di richieste.
 */
const MIC_TENTATIVI_MAX = 6
const MIC_RETRY_MS = 5_000

// ── Sessione ─────────────────────────────────────────────────────────────────

export class CallSession {
  readonly callId: string
  readonly peerPubkey: string
  readonly direction: CallDirection
  callType: CallType

  private state: CallState = 'idle'
  private pc: RTCPeerConnection | null = null
  private localStream: MediaStream | null = null
  private remoteStream: MediaStream | null = null

  /** SDP dell'offer entrante, tenuto in attesa dell'accept. */
  private pendingOffer: string | null = null
  /** Un accept è già in corso: vedi il commento in accept(). */
  private accepting = false

  /** Candidate arrivati dopo la creazione della PeerConnection ma prima di setRemoteDescription. */
  private sessionCandidates: RTCIceCandidateInit[] = []
  /** Candidate locali prodotti prima che l'offer/answer sia stata pubblicata. */
  private outgoingCandidateQueue: RTCIceCandidateInit[] = []
  private localDescriptionSent = false

  // Perfect negotiation
  private readonly polite: boolean
  private makingOffer = false

  private ringTimer: ReturnType<typeof setTimeout> | null = null
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null
  private disconnectRecoveryTimer: ReturnType<typeof setTimeout> | null = null
  private turnRenewTimer: ReturnType<typeof setTimeout> | null = null
  private lastRecoveryAt = 0
  /**
   * Un 25053 gia' cifrato e firmato, pronto da spedire senza attendere nulla.
   *
   * Chiudere la scheda non lascia tempo per `await`: cifrare il segnale passa
   * dal crypto worker, pubblicarlo dai relay, e la pagina muore prima. Senza,
   * il peer resta fino a ICE_DISCONNECT_GRACE_MS a parlare da solo, col proprio
   * microfono aperto verso una pagina che non esiste piu' e senza alcun segno
   * che la chiamata sia finita. Preparato in anticipo, l'invio si riduce a una
   * `send()` sul socket gia' aperto, che il browser svuota anche mentre chiude.
   */
  private armedHangup: Event | null = null
  private armTimer: ReturnType<typeof setInterval> | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private connectedAt = 0
  private relayForced = false
  /** La configurazione ICE corrente contiene almeno un server TURN. */
  private relayInConfig = false
  /** È mai passata dal relay: serve allo storico, non all'indicatore. */
  private relayDetected = false
  /** Cosa sta dicendo l'indicatore in questo momento, per non riemettere invano. */
  private relayShown: RelayStatus = { relayed: false, addressExposed: false }
  private relayWatch: ReturnType<typeof setInterval> | null = null
  private iceRestartTried = false
  /** I tipi di candidate locali raccolti nel giro di gathering corrente. Si
   *  azzera a ogni ICE restart: quello che conta è cosa offriamo ADESSO. */
  private localCandidateTypes = new Set<string>()
  /**
   * La raccolta è finita e non è uscito nulla che il peer possa raggiungere da
   * fuori dalla nostra LAN: solo candidate host, nessun srflx, nessun relay.
   *
   * Non è una curiosità diagnostica, è la fine della chiamata: il TURN del peer
   * non ci salva. Per accettare il nostro traffico deve installare una
   * permission sull'IP da cui arriva, e l'unico IP che conosce è quello nei
   * nostri candidate — un indirizzo privato, che non combacerà mai con l'IP
   * pubblico da cui i pacchetti escono davvero. Quindi il relay li scarta, e
   * nell'altro verso il peer spara verso un indirizzo che non esiste.
   * Osservato in webrtc-internals il 2026-09-13, con lo STUN che non rispondeva.
   */
  private noPublicPath = false
  /** La configurazione ICE risolta, prima che la scala STUN la riscriva. */
  private iceBase: IceConfig | null = null
  /** Il gradino della scala STUN in uso. Vedi STUN_LADDER. */
  private stunRung = 0
  private stunTimer: ReturnType<typeof setTimeout> | null = null
  /** C'è un gradino nuovo in configurazione che aspetta di poter ripartire. */
  private pendingStunRestart = false
  private ended = false

  /** Il sender della nostra traccia video, se esiste. Tenuto per RIUSARLO allo
   *  spegnimento e alla riaccensione: un secondo `addTrack` creerebbe un
   *  transceiver in più, e con lui una m-line in più a ogni ciclo. */
  private videoSender: RTCRtpSender | null = null
  private videoShown: VideoState = { local: false, remote: false }
  private cameraFacing: 'user' | 'environment' = 'user'
  /** Monotono: una volta acceso non torna indietro. Va nello storico. */
  private videoEverActive = false
  /** Un cambio di stato video è già in volo: senza, due tocchi rapidi sul
   *  bottone aprirebbero due getUserMedia e due rinegoziazioni. */
  private videoBusy = false

  /**
   * Il sender della NOSTRA traccia audio.
   *
   * Tenuto per la stessa ragione del video, ma per un guasto diverso: il browser
   * può TERMINARE la traccia microfono a chiamata in corso (schermo spento,
   * altra app che prende il dispositivo). Da lì in poi il sender spedisce
   * silenzio e nessuno se ne accorge — nemmeno chi ci ascolta sa perché. Con il
   * sender in mano la traccia nuova si mette al posto della morta con
   * `replaceTrack`, senza rinegoziare.
   */
  private audioSender: RTCRtpSender | null = null
  /** Il microfono è da riprendere (traccia terminata o mutata dal sistema). */
  private micDaRecuperare = false
  /** Un recupero è in corso: senza, due eventi ravvicinati chiedono due volte il dispositivo. */
  private micRecovering = false
  /** Lo stato di muto vive qui: la traccia recuperata deve rispettarlo. */
  private micMuted = false
  /** Tentativi fatti dall'ultimo evento, per non ripetere all'infinito. */
  private micTentativi = 0
  private micRetryTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * Il ritorno in primo piano è il momento in cui il microfono torna ottenibile:
   * mentre la pagina è nascosta il browser non lo concede. Campo e non metodo
   * perché va rimosso con lo stesso riferimento con cui è stato aggiunto.
   */
  private readonly micVisibilityHandler = (): void => {
    if (this.ended || typeof document === 'undefined') return
    if (document.visibilityState !== 'visible') return
    // Contesto nuovo: il dispositivo può essersi liberato, quindi si riprova.
    this.micTentativi = 0
    if (this.micDaRecuperare) void this.recuperaMicrofono()
  }

  private constructor(
    private readonly deps: CallSessionDeps,
    private readonly events: CallSessionEvents,
    params: { callId: string; peerPubkey: string; direction: CallDirection; callType: CallType },
  ) {
    this.callId = params.callId
    this.peerPubkey = params.peerPubkey
    this.direction = params.direction
    this.callType = params.callType
    this.polite = losesGlare(deps.selfPubkey, params.peerPubkey)
  }

  // ── Fabbriche ──────────────────────────────────────────────────────────────

  /** Avvia una chiamata in uscita: crea la PeerConnection, pubblica il 25050 e squilla. */
  static async startOutgoing(
    deps: CallSessionDeps,
    events: CallSessionEvents,
    peerPubkey: string,
    callType: CallType,
    /** Configurazione già controllata dallo store. Vedi openMedia. */
    iceVerificata?: IceConfig,
  ): Promise<CallSession> {
    const session = new CallSession(deps, events, {
      callId: newCallId(),
      peerPubkey,
      direction: 'out',
      callType,
    })
    await session.openMedia(iceVerificata)
    const offer = await session.pc!.createOffer()
    await session.pc!.setLocalDescription(offer)
    session.setState('offering')
    await session.sendSignal(
      buildOffer({
        callId: session.callId,
        recipientPubkey: peerPubkey,
        sdp: session.pc!.localDescription?.sdp ?? offer.sdp ?? '',
        callType,
      }),
    )
    // `sendSignal` NON rilancia: su un fallimento critico chiude la sessione e
    // basta. Senza questo controllo `startOutgoing` restituirebbe una sessione
    // GIÀ MORTA, che il chiamante metterebbe nello store, e da lì il guard
    // "una chiamata alla volta" bloccherebbe ogni chiamata futura fino al
    // reload, con la suoneria che nessuno ferma più e un 25053 fantasma dopo
    // sessanta secondi. Bastava un relay irraggiungibile.
    if (session.getState() === 'ended') {
      throw new Error(t('calls.error.signalUndelivered'))
    }
    session.flushOutgoingCandidates()
    session.armRingTimeout()
    return session
  }

  /**
   * Registra un offer entrante e mette la sessione in stato "incoming". Non tocca
   * media né rete: finché l'utente non accetta, al chiamante non trapela nulla - 
   * né che siamo online né dove siamo.
   */
  static fromIncomingOffer(
    deps: CallSessionDeps,
    events: CallSessionEvents,
    signal: CallSignal,
  ): CallSession {
    if (signal.kind !== KIND_CALL_OFFER || !signal.sdp) {
      throw new Error(t('calls.error.offerNeedsSdp'))
    }
    const session = new CallSession(deps, events, {
      callId: signal.callId,
      peerPubkey: signal.senderPubkey,
      direction: 'in',
      callType: signal.callType ?? 'voice',
    })
    session.pendingOffer = signal.sdp
    session.setState('incoming')
    session.armRingTimeout()
    return session
  }

  // ── Comandi utente ─────────────────────────────────────────────────────────

  /** Accetta la chiamata entrante: da qui in poi il nostro IP diventa visibile al peer. */
  async accept(iceVerificata?: IceConfig): Promise<void> {
    // `state` resta 'incoming' per TUTTA la durata di openMedia, che aspetta
    // le credenziali ICE dalla rete e poi il dialogo del permesso microfono,
    // cioè secondi. Senza questo flag due tocchi su "Rispondi" passavano
    // entrambi il guard, aprivano due PeerConnection e due getUserMedia, e la
    // prima coppia restava orfana: microfono acceso a chiamata finita.
    if (this.accepting || this.ended) return
    if (this.state !== 'incoming' || !this.pendingOffer) return
    this.accepting = true
    this.clearRingTimeout()
    try {
      await this.openMedia(iceVerificata)
      await this.pc!.setRemoteDescription({ type: 'offer', sdp: this.pendingOffer })
      this.pendingOffer = null
      await this.drainRemoteCandidates()
      const answer = await this.pc!.createAnswer()
      await this.pc!.setLocalDescription(answer)
      // DOPO setLocalDescription: per chi risponde a una videochiamata, e'
      // l'applicazione della propria answer a fissare currentDirection sul
      // transceiver video remoto. Senza questa chiamata, remoteVideo restava
      // false e chi rispondeva vedeva solo l'avatar.
      this.refreshRemoteVideo()
      this.setState('connecting')
      await this.sendSignal(
        buildAnswer({
          callId: this.callId,
          recipientPubkey: this.peerPubkey,
          sdp: this.pc!.localDescription?.sdp ?? answer.sdp ?? '',
        }),
      )
      this.flushOutgoingCandidates()
    } catch (e) {
      // Sessione già chiusa (l'altro ha riagganciato mentre il permesso era
      // sullo schermo): è successo quello che doveva, non c'è nessun guasto da
      // mostrare all'utente.
      if (this.ended) return
      this.fail(t('calls.error.acceptFailed', { reason: e instanceof Error ? e.message : String(e) }))
    } finally {
      this.accepting = false
    }
  }

  /**
   * Rifiuta esplicitamente. Il 25054 dice al chiamante che siamo online: è una
   * conseguenza voluta di un'azione dell'utente. Chi non vuole rivelarlo lascia
   * scadere lo squillo, oppure spegne del tutto le chiamate in Impostazioni, in
   * quel caso l'offer non arriva nemmeno a creare una sessione.
   */
  async reject(): Promise<void> {
    if (this.state !== 'incoming') return
    await this.sendSignal(buildReject({ callId: this.callId, recipientPubkey: this.peerPubkey }))
    this.end('rejected-local')
  }

  async hangup(): Promise<void> {
    if (this.ended) return
    await this.sendSignal(buildHangup({ callId: this.callId, recipientPubkey: this.peerPubkey }))
    this.end('hangup-local')
  }

  setMicMuted(muted: boolean): void {
    // Lo stato si ricorda: la traccia recuperata dopo un guasto nasce attiva, e
    // senza questo chi si era zittito si ritroverebbe a trasmettere di nuovo —
    // cioè il pulsante del muto smetterebbe di funzionare proprio nel momento in
    // cui serve di più.
    this.micMuted = muted
    for (const t of this.localStream?.getAudioTracks() ?? []) t.enabled = !muted
  }

  /**
   * Accende o spegne la NOSTRA fotocamera a chiamata in corso.
   *
   * Sostituisce il vecchio `setCameraEnabled`, che si limitava a mettere
   * `enabled = false` sulla traccia: la fotocamera restava aperta (spia
   * compresa), la m-line video restava viva e al peer arrivavano fotogrammi
   * neri, indistinguibili, da lui, da un video assente.
   *
   * INTEROPERABILITÀ: il cambio di tipo viaggia SOLO dentro l'SDP di un 25055,
   * a cui il peer risponde con un 25051 sullo stesso call-id. Nessun kind
   * nuovo, nessun tag nuovo, `call-type` resta dov'era, sul 25050, a dire
   * come la chiamata è cominciata. Un client che di questa funzione non sa
   * nulla vede una rinegoziazione ordinaria.
   */
  async setLocalVideo(enabled: boolean): Promise<void> {
    // Solo su una chiamata viva: prima dell'accept non esiste PeerConnection
    // (è la difesa contro il leak dell'IP allo squillo) e non c'è niente da
    // rinegoziare.
    if (this.ended || !this.pc || this.state !== 'connected') return
    if (enabled === this.videoShown.local) return
    if (this.videoBusy) return
    this.videoBusy = true
    try {
      if (enabled) await this.addLocalVideo()
      else this.removeLocalVideo()
    } finally {
      this.videoBusy = false
    }
  }

  /**
   * Accende la fotocamera. Il 25055 NON parte da qui: aggiungere la traccia (o
   * riportare a 'sendrecv' un transceiver che era 'recvonly') fa scattare
   * `onnegotiationneeded`, che chiama `renegotiate()`. Farlo anche a mano
   * manderebbe due offer, lo stesso difetto già visto e corretto sull'avvio.
   */
  private async addLocalVideo(): Promise<void> {
    const media = this.deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c))
    let stream: MediaStream
    try {
      // Solo video: l'audio sta già girando, e richiederlo di nuovo
      // aggiungerebbe una seconda traccia microfono alla stessa chiamata.
      stream = await media({ video: true })
    } catch (e) {
      // A differenza dell'avvio, qui NON si abbatte la chiamata. Peggio di una
      // fotocamera che non si accende c'è solo una voce che si interrompe per
      // colpa della fotocamera: si dice cos'è successo e si prosegue a voce.
      const messaggio = mediaErrorMessage(e, {
        a: 'calls.media.toCam',
        il: 'calls.media.theCam',
        rimedio: RIMEDIO_IN_CHIAMATA,
      })
      this.events.onError?.(t('calls.error.cameraOff', { reason: messaggio ?? String(e) }))
      return
    }

    const track = stream.getVideoTracks()[0]
    // La sessione può essere finita mentre il permesso era sullo schermo: la
    // stessa trappola già chiusa in openMedia. Senza questo, la fotocamera
    // resterebbe accesa su una chiamata che non c'è più.
    if (!track || this.ended || !this.pc || !this.localStream) {
      for (const t of stream.getTracks()) t.stop()
      return
    }

    // La traccia entra nello stream che la UI sta già mostrando: l'anteprima
    // locale la vede comparire senza che l'oggetto MediaStream cambi identità.
    this.localStream.addTrack(track)

    if (this.videoSender) {
      // Riuso: c'era già un transceiver video, spento con replaceTrack(null).
      await this.videoSender.replaceTrack(track)
      const tr = this.pc.getTransceivers().find((t) => t.sender === this.videoSender)
      // Se è già 'sendrecv' (il peer manda video e noi ricevevamo soltanto) la
      // m-line è pronta così com'è: il media riparte senza rinegoziare.
      if (tr && tr.direction !== 'sendrecv') tr.direction = 'sendrecv'
    } else {
      this.videoSender = this.pc.addTrack(track, this.localStream)
    }

    this.emitVideoState({ local: true })
  }

  /**
   * Spegne la fotocamera davvero: niente più invio, niente più cattura.
   *
   * `replaceTrack(null)` da solo non cambierebbe l'SDP, quindi non ci sarebbe
   * nessuna rinegoziazione e il peer resterebbe con l'ultimo fotogramma
   * congelato, il difetto di prima con un altro nome. È il passaggio a
   * `recvonly` a produrre `a=recvonly` (RFC 3264, che libwebrtc gestisce) e a
   * far scattare `onnegotiationneeded`.
   *
   * Non si usa `transceiver.stop()`: porterebbe la m-line a porta 0 e aprirebbe
   * il capitolo del riciclo delle m-line, molto più fragile in interop.
   */
  private removeLocalVideo(): void {
    if (!this.pc) return
    const tr = this.videoSender
      ? this.pc.getTransceivers().find((t) => t.sender === this.videoSender)
      : undefined
    void this.videoSender?.replaceTrack(null)
    if (tr && tr.direction !== 'recvonly' && tr.direction !== 'inactive') {
      tr.direction = 'recvonly'
    }
    for (const t of this.localStream?.getVideoTracks() ?? []) {
      this.localStream?.removeTrack(t)
      // È QUESTO, e non `enabled = false`, che chiude la fotocamera e spegne la
      // spia. Riaccenderla vorrà un nuovo getUserMedia, ed è corretto così.
      t.stop()
    }
    this.emitVideoState({ local: false })
    this.cameraFacing = 'user'
  }

  /**
   * Alterna fotocamera frontale e posteriore durante una videochiamata attiva.
   * Usa `replaceTrack` sullo stesso sender: nessuna rinegoziazione SDP e audio
   * mai interrotto. Gestisce anche i telefoni che non consentono di aprire due
   * fotocamere contemporaneamente.
   */
  async switchCamera(): Promise<'user' | 'environment' | null> {
    if (this.ended || !this.pc || !this.localStream || !this.videoShown.local || this.videoBusy) {
      return null
    }
    this.videoBusy = true
    const nextFacing: 'user' | 'environment' = this.cameraFacing === 'user' ? 'environment' : 'user'
    const media = this.deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c))
    const oldTracks = this.localStream.getVideoTracks()
    try {
      let stream: MediaStream | null = null
      try {
        stream = await media({ video: { facingMode: { exact: nextFacing } } })
      } catch {
        // Molti telefoni Android/iOS non possono tenere aperte due camere insieme:
        // chiudi la vecchia traccia prima di richiedere l'altra.
        for (const oldTrack of oldTracks) {
          this.localStream.removeTrack(oldTrack)
          oldTrack.stop()
        }
        try {
          stream = await media({ video: { facingMode: { ideal: nextFacing } } })
        } catch {
          // Ultimo paracadute: riapri la camera predefinita per non lasciare il video morto.
          stream = await media({ video: true })
          const fallbackTrack = stream.getVideoTracks()[0]
          if (fallbackTrack && !this.ended && this.pc && this.localStream) {
            this.localStream.addTrack(fallbackTrack)
            if (this.videoSender) await this.videoSender.replaceTrack(fallbackTrack)
          } else {
            for (const tr of stream.getTracks()) tr.stop()
          }
          return this.cameraFacing
        }
      }

      const newTrack = stream.getVideoTracks()[0]
      if (!newTrack || this.ended || !this.pc || !this.localStream) {
        for (const tr of stream.getTracks()) tr.stop()
        return null
      }

      for (const oldTrack of oldTracks) {
        if (this.localStream.getTracks().includes(oldTrack)) {
          this.localStream.removeTrack(oldTrack)
        }
        oldTrack.stop()
      }
      this.localStream.addTrack(newTrack)
      if (this.videoSender) {
        await this.videoSender.replaceTrack(newTrack)
      }
      this.cameraFacing = nextFacing
      return this.cameraFacing
    } catch (e) {
      const messaggio = mediaErrorMessage(e, {
        a: 'calls.media.toCam',
        il: 'calls.media.theCam',
        rimedio: RIMEDIO_IN_CHIAMATA,
      })
      this.events.onError?.(t('calls.error.cameraOff', { reason: messaggio ?? String(e) }))
      return null
    } finally {
      this.videoBusy = false
    }
  }

  /**
   * Il peer ci sta mandando video?
   *
   * Si legge dal transceiver, NON dagli eventi mute/unmute della traccia
   * remota: Safari li emette in modo inaffidabile, ed è proprio la piattaforma
   * dove queste chiamate girano di più. È la stessa ragione per cui
   * l'indicatore di relay fa polling invece di ascoltare
   * `selectedcandidatepairchange`.
   *
   * `currentDirection` è dal NOSTRO punto di vista: il peer sta inviando se
   * riceviamo, cioè in 'sendrecv' (mandiamo entrambi) o 'recvonly' (manda solo
   * lui). Va richiamata dopo ogni setRemoteDescription, che è l'unico momento
   * in cui quel valore può essere cambiato.
   */
  private refreshRemoteVideo(): void {
    if (!this.pc) return
    // Sta dentro il try di onRemoteAnswer e onRemoteRenegotiate, dove un throw
    // finisce in fail() e chiude la chiamata. Un INDICATORE non può avere quel
    // potere: se non riusciamo a leggere i transceiver si lascia l'ultimo
    // valore noto, esattamente come fa refreshRelayIndicator quando getStats
    // non risponde. Meglio un layout fermo di una chiamata abbattuta.
    let attivo: boolean
    try {
      attivo = this.pc.getTransceivers().some((t) => {
        if (t.receiver?.track?.kind !== 'video') return false
        return t.currentDirection === 'sendrecv' || t.currentDirection === 'recvonly'
      })
    } catch {
      return
    }
    this.emitVideoState({ remote: attivo })
  }

  private emitVideoState(patch: Partial<VideoState>): void {
    const next: VideoState = { ...this.videoShown, ...patch }
    if (next.local === this.videoShown.local && next.remote === this.videoShown.remote) return
    this.videoShown = next
    if (next.local || next.remote) this.videoEverActive = true
    this.events.onVideoStateChange?.(next)
  }

  // ── Segnali entranti ───────────────────────────────────────────────────────

  /** Instrada un segnale già validato. Ignora in silenzio quelli di altre chiamate. */
  async handleSignal(signal: CallSignal): Promise<void> {
    if (this.ended) return
    if (signal.callId !== this.callId || signal.senderPubkey !== this.peerPubkey) return

    switch (signal.kind) {
      case KIND_CALL_ANSWER:
        await this.onRemoteAnswer(signal)
        break
      case KIND_CALL_CANDIDATE:
        await this.onRemoteCandidate(signal)
        break
      case KIND_CALL_RENEGOTIATE:
        await this.onRemoteRenegotiate(signal)
        break
      case KIND_CALL_HANGUP:
        this.end('hangup-remote')
        break
      case KIND_CALL_REJECT:
        this.end('rejected-remote')
        break
      case KIND_CALL_OFFER:
        // Un secondo 25050 sullo stesso call-id non è previsto: la rinegoziazione
        // ha un kind suo. Ignorato.
        break
    }
  }

  private async onRemoteAnswer(signal: CallSignal): Promise<void> {
    if (!this.pc || !signal.sdp) return
    // Un answer che arriva quando non stiamo aspettando nulla (doppio invio, o
    // arrivato da due relay dopo il dedup) romperebbe lo stato della PeerConnection.
    if (this.pc.signalingState !== 'have-local-offer') return
    try {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
      // Anche l'answer può cambiare chi manda video: è la risposta alla NOSTRA
      // rinegoziazione, ed è lì che il peer dice se accetta di ricevere o se a
      // sua volta invia.
      this.refreshRemoteVideo()
      await this.drainRemoteCandidates()
      if (this.state === 'offering') this.setState('connecting')
      this.clearRingTimeout()
    } catch (e) {
      this.fail(`SDP di risposta non accettata: ${String(e)}`)
    }
  }

  private async onRemoteCandidate(signal: CallSignal): Promise<void> {
    if (!signal.candidate) return
    // Prima di setRemoteDescription addIceCandidate lancia: si accumula.
    if (!this.pc || !this.pc.remoteDescription) {
      // Con un tetto: il peer di questa chiamata è già filtrato (call-id e
      // mittente devono corrispondere), ma resta una coda che cresce su input
      // altrui. Una raccolta ICE reale sta ampiamente sotto questo numero;
      // oltre, i candidate in più non aggiungono percorsi, aggiungono memoria.
      if (this.sessionCandidates.length < SESSION_BUFFER_MAX) {
        this.sessionCandidates.push(signal.candidate)
      }
      return
    }
    try {
      await this.pc.addIceCandidate(signal.candidate)
    } catch {
      // Un candidate malformato o già scaduto non è motivo per abbattere la
      // chiamata: ICE prosegue con gli altri.
    }
  }

  private async onRemoteRenegotiate(signal: CallSignal): Promise<void> {
    if (!this.pc || !signal.sdp) return
    const collision = this.makingOffer || this.pc.signalingState !== 'stable'

    if (collision && !this.polite) {
      // Pubkey più alta: la nostra offer ha la precedenza, la loro si ignora.
      return
    }
    try {
      // Il rollback ESPLICITO è valido solo in 'have-local-offer'. `collision`
      // però è vera anche quando `makingOffer` è già alzato ma
      // setLocalDescription non è ancora arrivata: lì lo stato è ancora
      // 'stable', e `setLocalDescription({type:'rollback'})` solleva
      // InvalidStateError. Finiva nel catch, chiamava fail(), e una chiamata
      // sana veniva abbattuta da una rinegoziazione che doveva solo cedere il
      // passo.
      //
      // Il pattern canonico non fa questa chiamata: si affida al rollback
      // IMPLICITO di setRemoteDescription, che i browser eseguono da soli
      // quando ricevono un'offer in 'have-local-offer'. Qui lo si tiene
      // esplicito solo dove è lecito, e altrove si lascia fare a loro.
      if (collision && this.pc.signalingState === 'have-local-offer') {
        await this.pc.setLocalDescription({ type: 'rollback' })
      }
      await this.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
      await this.drainRemoteCandidates()
      const answer = await this.pc.createAnswer()
      await this.pc.setLocalDescription(answer)
      // DOPO setLocalDescription, non prima: per chi risponde è l'applicazione
      // della propria answer a fissare `currentDirection`. Letto subito dopo
      // setRemoteDescription darebbe ancora il valore della negoziazione
      // precedente, e il layout resterebbe indietro di un giro.
      this.refreshRemoteVideo()
      // La spec è esplicita: alla rinegoziazione si risponde con un 25051, con lo
      // stesso call-id. Non con un altro 25055.
      await this.sendSignal(
        buildAnswer({
          callId: this.callId,
          recipientPubkey: this.peerPubkey,
          sdp: this.pc.localDescription?.sdp ?? answer.sdp ?? '',
        }),
      )
    } catch (e) {
      this.fail(t('calls.error.renegotiationFailed', { reason: String(e) }))
    }
  }

  // ── WebRTC ─────────────────────────────────────────────────────────────────

  /**
   * `iceVerificata`: con "sempre relay" lo store ha già controllato che QUESTA
   * configurazione abbia un relay. Risolverla di nuovo poteva darne un'altra
   * senza relay (cache scaduta nel frattempo), e la chiamata partiva in diretta
   * senza chiedere niente.
   */
  private async openMedia(iceVerificata?: IceConfig): Promise<void> {
    const risolta = iceVerificata ?? await this.deps.resolveIce()
    // "Sempre relay" si può applicare solo se un TURN esiste davvero: con
    // iceTransportPolicy 'relay' e nessun server TURN, ICE non genera alcun
    // candidate e la chiamata non parte. Meglio una chiamata diretta di una
    // chiamata che non squilla, la UI segnala che la modalità non è attiva.
    this.relayForced = this.deps.forceRelay() && risolta.hasRelay

    // Il relay lo mette CHI CHIAMA. Chi risponde parte senza TURN, a meno che non
    // abbia scelto "sempre relay", in quel caso il relay gli serve per nascondere
    // il proprio indirizzo e glielo si dà comunque.
    //
    // Non è un risparmio contabile fine a sé stesso: quando entrambi i peer
    // offrono un candidate relay è ICE a decidere quale finisce nel percorso, e
    // il consumo diventa imprevedibile. Con un solo relay in gioco, il traffico è
    // attribuibile a chi ha iniziato la chiamata.
    //
    // La connettività non ci rimette: un solo TURN nella coppia basta anche col
    // NAT simmetrico dall'altra parte (le permission TURN sono per indirizzo IP,
    // la porta è ignorata, RFC 5766), e se comunque ICE fallisce interviene
    // addRelayAndRestart.
    // Con la policy 'relay' non vengono generati candidate host o srflx: non
    // c'è nessun indirizzo da esporre, ed è l'unico caso in cui si può
    // affermarlo. In tutti gli altri l'esposizione si constata guardando cosa
    // esce davvero (vedi onicecandidate), non cosa speriamo.
    this.relayShown = { relayed: this.relayForced, addressExposed: false }
    this.events.onRelayDecided?.(this.relayShown)

    const serveRelay = this.direction === 'out' || this.relayForced
    const ice = serveRelay ? risolta : withoutRelay(risolta)
    this.relayInConfig = ice.hasRelay
    // Si tiene la configurazione risolta perché ogni gradino della scala STUN la
    // riscrive: withStunRung lascia i TURN dove sono e sostituisce l'unico STUN.
    this.iceBase = ice

    const pc = (this.deps.createPeerConnection ?? ((c) => new RTCPeerConnection(c)))({
      iceServers: withStunRung(ice, this.stunRung).iceServers,
      iceTransportPolicy: this.relayForced ? 'relay' : 'all',
    })
    this.pc = pc
    this.armStunEscalation()

    const media = this.deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c))
    let stream: MediaStream
    try {
      stream = await media({ audio: true, video: this.callType === 'video' })
    } catch (e) {
      // Il messaggio del browser finisce sotto gli occhi dell'utente, e da solo
      // non dice mai cosa fare: "Permission denied" e "Requested device not
      // found" sono due problemi diversi con due rimedi diversi, e nessuno dei
      // due si risolve riprovando.
      const video = this.callType === 'video'
      const messaggio = mediaErrorMessage(e, {
        a: video ? 'calls.media.toMicCam' : 'calls.media.toMic',
        il: video ? 'calls.media.theMicCam' : 'calls.media.theMic',
        rimedio: RIMEDIO_AVVIO,
      })
      // Qui l'errore ABBATTE la chiamata, ed è giusto: una chiamata senza
      // microfono non è una chiamata. All'accensione della fotocamera a
      // sessione viva vale l'opposto, vedi setLocalVideo.
      if (messaggio) throw new Error(messaggio)
      throw e
    }

    // La sessione può essere finita mentre il permesso era sullo schermo: un
    // hangup remoto chiude tutto, ma `end()` non può fermare tracce che in quel
    // momento non esistevano ancora. Senza questa pulizia il microfono restava
    // acceso a chiamata conclusa, proprio il buco che l'invariante 1 esiste
    // per chiudere.
    if (this.ended || this.pc !== pc) {
      for (const t of stream.getTracks()) t.stop()
      try {
        pc.close()
      } catch {
        /* già chiusa da end() */
      }
      throw new Error(t('calls.error.mediaNotReady'))
    }

    this.localStream = stream
    this.micMuted = false
    this.micDaRecuperare = false
    this.micTentativi = 0
    for (const track of stream.getTracks()) {
      const sender = pc.addTrack(track, stream)
      // Il sender video si tiene da subito: allo spegnimento va riusato, non
      // ricreato. Vale anche per una chiamata nata video, che può tornare
      // vocale e poi di nuovo video nella stessa sessione.
      if (track.kind === 'video') this.videoSender = sender
      // Il microfono va anche SORVEGLIATO, non solo aggiunto: il browser può
      // terminarlo a chiamata in corso, e senza un sender da rimpiazzare non
      // esisterebbe alcun modo di riprenderlo.
      if (track.kind === 'audio') {
        this.audioSender = sender
        this.sorvegliaMicrofono(track)
      }
    }
    this.registraVisibilita()
    this.events.onLocalStream?.(stream)
    // Lo stato di partenza si constata dalle tracce che ci sono davvero, non
    // dal callType richiesto: getUserMedia può aver dato meno di quanto chiesto.
    this.emitVideoState({ local: stream.getVideoTracks().length > 0 })

    pc.onicecandidate = (ev) => {
      // `null` significa "raccolta finita", e va SPEDITO. Senza, l'ICE agent del
      // peer non sa che non arriveranno altri candidate e, per spec, non passa
      // mai a 'failed': resta in 'checking'. Tutto il recupero col relay è
      // appeso a quello stato, quindi scartare questo evento significava che una
      // chiamata senza percorso diretto restava "connessione…" per sempre.
      const init = ev.candidate
        ? (ev.candidate.toJSON ? ev.candidate.toJSON() : (ev.candidate as RTCIceCandidateInit))
        : END_OF_CANDIDATES
      const tipo = ev.candidate ? candidateType(ev.candidate) : null
      if (tipo) this.localCandidateTypes.add(tipo)
      // Un indirizzo raggiungibile è uscito: lo STUN in uso ha fatto il suo
      // lavoro e non c'è nessun gradino da salire.
      if (tipo && tipo !== 'host') this.clearStunEscalation()
      // Un candidate che non sia di tipo relay porta con sé un indirizzo
      // raggiungibile: host quello locale, srflx quello pubblico visto dal
      // NAT. Spedirlo significa consegnarlo al peer, e non si può richiamare
      // indietro. Da qui in poi nessun indicatore può dire "non rivelato".
      if (tipo && tipo !== 'relay') {
        this.markAddressExposed()
      }
      if (!ev.candidate) this.onGatheringComplete()
      if (!this.localDescriptionSent) {
        this.outgoingCandidateQueue.push(init)
        return
      }
      void this.sendSignal(
        buildCandidate({ callId: this.callId, recipientPubkey: this.peerPubkey, candidate: init }),
      )
    }

    pc.ontrack = (ev) => {
      // Accumula tutte le tracce remote (audio + video) in un unico MediaStream
      // persistente: se un peer (es. Android o rinegoziazione streamless) invia
      // tracce senza stream, una nuova traccia video non deve sostituire lo
      // stream audio esistente.
      const incomingTracks = ev.streams[0]?.getTracks() ?? [ev.track]
      if (!this.remoteStream) {
        this.remoteStream = ev.streams[0] ?? new MediaStream(incomingTracks)
        this.events.onRemoteStream?.(this.remoteStream)
        return
      }
      let changed = false
      for (const t of incomingTracks) {
        if (!this.remoteStream.getTracks().includes(t)) {
          this.remoteStream.addTrack(t)
          changed = true
        }
      }
      if (changed) {
        // Nuovo riferimento per forzare il re-bind su <audio>/<video> in React.
        const combined = new MediaStream(this.remoteStream.getTracks().filter((t) => t.readyState !== 'ended'))
        this.remoteStream = combined
        this.events.onRemoteStream?.(combined)
      }
    }

    pc.oniceconnectionstatechange = () => this.onIceStateChange()

    pc.onsignalingstatechange = () => {
      if (this.pc?.signalingState === 'stable') this.flushPendingStunRestart()
    }

    pc.onnegotiationneeded = () => {
      // Scatta anche subito dopo `addTrack`, PRIMA che la offer iniziale sia
      // partita: assecondarlo lì manderebbe un 25055 al posto, o peggio in
      // mezzo, del 25050. La rinegoziazione serve ai cambi a chiamata già
      // stabilita (fotocamera accesa, rete cambiata).
      //
      // Il guard dentro renegotiate() non bastava: controlla signalingState
      // DOPO createOffer, e in quel momento la nostra setLocalDescription non
      // è ancora atterrata, quindi lo stato risulta ancora 'stable' e passano
      // entrambe. Visto in webrtc-internals su una chiamata vera: due
      // createOffer nello stesso istante e un setLocalDescriptionOnFailure.
      // Android aveva già questa guardia, il web no.
      if (this.state !== 'connected') return
      void this.renegotiate()
    }
  }

  private onIceStateChange(): void {
    const st = this.pc?.iceConnectionState
    if (st === 'connected' || st === 'completed') {
      this.clearDisconnectTimer()
      // La connessione è viva: riapre la possibilità di recupero per futuri cambi
      // rete (Wi-Fi ↔ 4G/5G) durante chiamate lunghe; il cooldown impedisce loop.
      this.iceRestartTried = false
      if (this.state !== 'connected') {
        this.connectedAt = this.nowMs()
        this.setState('connected')
        // Da qui in poi una chiusura brusca ha un costo per l'altro: si tiene
        // pronto il saluto. Prima non serve, se non c'e' media, il chiamante
        // ha gia' il timeout di squillo e il chiamato non ha nulla da chiudere.
        this.startHangupArming()
      }
      // Fuori dal ramo "prima volta": dopo un restart ICE si torna qui con la
      // sessione già connessa, ed è ESATTAMENTE il momento in cui il percorso
      // può essere cambiato da diretto a relay o viceversa.
      void this.refreshRelayIndicator()
      this.startRelayWatch()
      this.armTurnRenewal()
      return
    }
    if (st === 'disconnected') {
      // Prima si concede una finestra breve per rientro spontaneo, poi si tenta
      // attivamente un ICE restart (con credenziali TURN fresche se scadute)
      // invece di lasciar morire la chiamata senza provarci.
      if (!this.disconnectRecoveryTimer && !this.iceRestartTried && this.canAttemptRecoveryNow()) {
        this.disconnectRecoveryTimer = setTimeout(() => {
          this.disconnectRecoveryTimer = null
          if (!this.ended && this.pc?.iceConnectionState === 'disconnected' && !this.iceRestartTried) {
            this.attemptRecovery()
          }
        }, ICE_DISCONNECT_RECOVERY_MS)
      }
      if (!this.disconnectTimer) {
        this.disconnectTimer = setTimeout(() => this.fail(t('calls.error.connectionLost')), ICE_DISCONNECT_GRACE_MS)
      }
      return
    }
    if (st === 'failed') {
      this.clearDisconnectTimer()
      if (!this.iceRestartTried && this.canAttemptRecoveryNow()) {
        this.attemptRecovery()
        return
      }
      this.fail(this.connectFailureMessage())
    }
  }

  private canAttemptRecoveryNow(): boolean {
    return this.lastRecoveryAt === 0 || this.nowMs() - this.lastRecoveryAt >= ICE_RECOVERY_COOLDOWN_MS
  }

  /**
   * Tentativo di recupero quando ICE fallisce, resta disconnesso o scade il watchdog.
   *
   * Se siamo partiti senza TURN — o se le credenziali TURN effimere sono ormai
   * scadute — ricarica una configurazione ICE fresca prima di rinegoziare.
   */
  private attemptRecovery(): void {
    if (this.iceRestartTried) return
    this.iceRestartTried = true
    this.lastRecoveryAt = this.nowMs()
    // Il restart raccoglie da capo: la diagnosi va rifatta sui candidate nuovi,
    // che con il TURN appena messo in configurazione possono essere tutt'altri.
    this.localCandidateTypes = new Set()
    this.noPublicPath = false
    this.armStunEscalation()
    // Il restart richiede tempo suo: si riapre la finestra prima di arrendersi.
    if (this.state === 'connecting') this.armConnectTimeout(CONNECT_GIVEUP_MS)
    const turnExpired =
      this.relayInConfig &&
      this.iceBase?.source === 'flectos' &&
      this.nowMs() >= this.iceBase.expiresAt
    void (this.relayInConfig && !turnExpired
      ? this.renegotiate({ iceRestart: true })
      : this.addRelayAndRestart(turnExpired))
  }

  /**
   * Recupero per chi era partito senza TURN o con credenziali TURN scadute:
   * aggiorna i server relay nella configurazione e rinegozia con ICE restart.
   */
  private async addRelayAndRestart(forceRefresh = false): Promise<void> {
    if (!this.pc) return
    try {
      const ice = await this.deps.resolveIce(forceRefresh ? { force: true } : undefined)
      if (ice.hasRelay) {
        // Il gradino STUN raggiunto finora si tiene: la configurazione nuova
        // porta il TURN, non riporta indietro gli STUN già scartati.
        this.iceBase = ice
        this.pc.setConfiguration({
          iceServers: withStunRung(ice, this.stunRung).iceServers,
          iceTransportPolicy: this.relayForced ? 'relay' : 'all',
        })
        this.relayInConfig = true
        this.armTurnRenewal()
      }
      // Anche senza TURN il restart si fa comunque: la rete può essere cambiata
      // sotto i piedi (Wi-Fi→dati) e i candidate nuovi possono bastare. Meglio un
      // tentativo in più di una chiamata chiusa perché il relay non c'era.
      await this.renegotiate({ iceRestart: true })
    } catch (e) {
      this.fail(t('calls.error.recoveryFailed', { reason: String(e) }))
    }
  }

  /**
   * Rinnovo proattivo delle credenziali TURN effimere su chiamate molto lunghe.
   *
   * `expiresAt` include già il margine di anticipo rispetto alla scadenza reale
   * su Cloudflare: al timer si chiedono nuove credenziali, si aggiorna la
   * PeerConnection e si avvia un ICE restart morbido prima che il relay rifiuti
   * il Refresh.
   */
  private armTurnRenewal(): void {
    this.clearTurnRenewal()
    if (this.ended || this.state !== 'connected') return
    if (!this.relayInConfig || !this.iceBase || this.iceBase.source !== 'flectos') return
    const delayMs = Math.max(1_000, this.iceBase.expiresAt - this.nowMs())
    this.turnRenewTimer = setTimeout(() => {
      this.turnRenewTimer = null
      void this.renewTurnCredentials()
    }, delayMs)
  }

  private async renewTurnCredentials(): Promise<void> {
    if (this.ended || this.state !== 'connected' || !this.pc) return
    try {
      const ice = await this.deps.resolveIce({ force: true })
      if (this.ended || !this.pc) return
      if (ice.hasRelay) {
        this.iceBase = ice
        this.pc.setConfiguration({
          iceServers: withStunRung(ice, this.stunRung).iceServers,
          iceTransportPolicy: this.relayForced ? 'relay' : 'all',
        })
        this.armTurnRenewal()
        await this.renegotiate({ iceRestart: true })
      } else {
        this.scheduleTurnRenewRetry()
      }
    } catch {
      this.scheduleTurnRenewRetry()
    }
  }

  private scheduleTurnRenewRetry(): void {
    if (this.ended || this.state !== 'connected' || this.turnRenewTimer) return
    this.turnRenewTimer = setTimeout(() => {
      this.turnRenewTimer = null
      void this.renewTurnCredentials()
    }, TURN_RENEW_RETRY_MS)
  }

  private clearTurnRenewal(): void {
    if (this.turnRenewTimer) clearTimeout(this.turnRenewTimer)
    this.turnRenewTimer = null
  }

  private async renegotiate(options: { iceRestart?: boolean } = {}): Promise<void> {
    if (!this.pc || this.ended || this.makingOffer) return
    try {
      this.makingOffer = true
      const offer = await this.pc.createOffer(options.iceRestart ? { iceRestart: true } : undefined)
      // Fra createOffer e setLocalDescription lo stato può essere cambiato (un
      // rollback concorrente): senza questo controllo si lancerebbe InvalidState.
      if (this.pc.signalingState !== 'stable') return
      await this.pc.setLocalDescription(offer)
      await this.sendSignal(
        buildRenegotiate({
          callId: this.callId,
          recipientPubkey: this.peerPubkey,
          sdp: this.pc.localDescription?.sdp ?? offer.sdp ?? '',
        }),
      )
    } catch (e) {
      this.events.onError?.(t('calls.error.renegotiationUnsuccessful', { reason: String(e) }))
    } finally {
      this.makingOffer = false
    }
  }

  /**
   * Il media sta passando dal TURN? Serve solo per lo storico e per l'indicatore
   * in UI. Best-effort: getStats ha forme diverse fra browser, e sbagliare qui non
   * deve poter far cadere una chiamata in corso.
   */
  /**
   * Il nostro indirizzo sta passando dal relay, ADESSO? `null` se non si può
   * saperlo.
   *
   * Si guarda il candidate LOCALE della coppia SELEZIONATA. Due precisazioni che
   * sembrano dettagli e non lo sono:
   *
   * - il candidate remoto non c'entra. Un relay dall'altra parte nasconde
   *   l'indirizzo del peer a noi, non il nostro a lui: con TURN è chi alloca a
   *   dover creare una permission verso l'indirizzo dell'altro, quindi il nostro
   *   esce comunque. L'unica cosa che ci nasconde è un relay NOSTRO.
   * - la coppia dev'essere quella selezionata, non una qualsiasi riuscita. ICE
   *   può averne diverse in stato "succeeded" e usarne una sola: dire "relay"
   *   perché ne esiste una inutilizzata sarebbe una protezione inventata.
   */
  private async currentRelayState(): Promise<boolean | null> {
    // Con iceTransportPolicy 'relay' non esistono candidate locali che non siano
    // relay: non c'è niente da verificare.
    if (this.relayForced) return true
    const pc = this.pc
    if (!pc) return null
    try {
      const stats = await pc.getStats()
      let pair: { localCandidateId?: string } | undefined
      let selectedId: string | undefined
      stats.forEach((report) => {
        const r = report as { type?: string; selectedCandidatePairId?: string }
        if (r.type === 'transport' && r.selectedCandidatePairId) selectedId = r.selectedCandidatePairId
      })
      if (selectedId) pair = stats.get(selectedId) as { localCandidateId?: string } | undefined
      if (!pair) {
        // Non tutti i browser espongono selectedCandidatePairId: altrove la
        // coppia in uso è quella marcata `selected`, o la nominata riuscita.
        stats.forEach((report) => {
          const r = report as {
            type?: string; selected?: boolean; nominated?: boolean; state?: string; localCandidateId?: string
          }
          if (r.type === 'candidate-pair' && (r.selected || (r.nominated && r.state === 'succeeded'))) pair = r
        })
      }
      const localId = pair?.localCandidateId
      if (!localId) return null
      const local = stats.get(localId) as { candidateType?: string } | undefined
      if (!local?.candidateType) return null
      return local.candidateType === 'relay'
    } catch {
      return null
    }
  }

  /**
   * Riallinea l'indicatore alla realtà, in entrambe le direzioni.
   *
   * Non basta guardare una volta all'aggancio: ICE può cambiare la coppia
   * selezionata in corsa (cambio rete, restart, una coppia migliore che vince),
   * e un indicatore fermo al primo valore finirebbe per dire "indirizzo non
   * rivelato" mentre l'indirizzo è appena uscito. È l'unica riga della UI che
   * fa una promessa di privacy verificabile: o è vera in ogni istante, o è
   * peggio che non averla.
   */
  private async refreshRelayIndicator(): Promise<void> {
    const adesso = await this.currentRelayState()
    // La sessione può essere finita mentre getStats() era in volo: scrivere
    // adesso vorrebbe dire aggiornare l'indicatore di una chiamata che non c'è
    // più.
    if (this.ended) return
    // Non lo sappiamo: si lascia quello che c'è invece di inventare un cambio.
    if (adesso === null) return
    // Per lo storico la domanda è diversa, «è mai passata dal relay», quindi
    // qui il vero resta appiccicato.
    if (adesso) this.relayDetected = true
    this.emitRelayStatus({ relayed: adesso })
  }

  /**
   * Arma l'attesa di un indirizzo pubblico per il gathering appena iniziato.
   *
   * Non serve con la policy 'relay': lì di STUN non se ne usa, i candidate sono
   * solo relay e arrivano dal TURN.
   */
  private armStunEscalation(): void {
    this.clearStunEscalation()
    if (this.relayForced || this.ended) return
    if (this.stunRung >= STUN_LADDER.length - 1) return
    this.stunTimer = setTimeout(() => this.escalateStun(), STUN_ESCALATION_MS)
  }

  private clearStunEscalation(): void {
    if (this.stunTimer) clearTimeout(this.stunTimer)
    this.stunTimer = null
  }

  /**
   * Il gradino corrente non ha prodotto un indirizzo pubblico: si passa al
   * successivo, DA SOLO.
   *
   * "Da solo" è il punto: `withStunRung` lascia in configurazione un unico
   * STUN, perché è la convivenza a fare danno — un server che risponde male
   * porta con sé le risposte degli altri, che passano tutte dallo stesso socket
   * (vedi FILTERED_NET_STUN in iceServers.ts). Il socket nuovo arriva
   * dall'ICE restart.
   */
  private escalateStun(): void {
    this.stunTimer = null
    if (this.ended || !this.pc || !this.iceBase) return
    if (this.state === 'connected') return
    if (this.stunRung >= STUN_LADDER.length - 1) return

    this.stunRung++
    this.pc.setConfiguration({
      iceServers: withStunRung(this.iceBase, this.stunRung).iceServers,
      iceTransportPolicy: this.relayForced ? 'relay' : 'all',
    })
    // Il gathering riparte da zero: la diagnosi va rifatta su quello nuovo.
    this.localCandidateTypes = new Set()
    this.noPublicPath = false

    // Un ICE restart in mezzo a una offer non ancora risposta non si può fare:
    // createOffer vuole lo stato 'stable'. Capita spesso, perché lo STUN muto lo
    // si scopre in tre secondi e il peer può squillare per un minuto. La nuova
    // configurazione è già applicata; il restart parte appena c'è una risposta.
    if (this.pc.signalingState !== 'stable') {
      this.pendingStunRestart = true
      return
    }
    this.armStunEscalation()
    void this.renegotiate({ iceRestart: true })
  }

  /** Il restart rimandato perché la sessione non era stabile. */
  private flushPendingStunRestart(): void {
    if (!this.pendingStunRestart || this.ended) return
    this.pendingStunRestart = false
    this.armStunEscalation()
    void this.renegotiate({ iceRestart: true })
  }

  /**
   * La raccolta ICE è finita: si guarda cosa è uscito davvero.
   *
   * Solo candidate host significa che nessuno, fuori dalla nostra LAN, ha un
   * indirizzo a cui risponderci — vedi `noPublicPath`. Dopo il recupero col
   * relay non resta niente da tentare, e si accorcia l'attesa invece di far
   * scadere i 25 secondi buoni davanti a uno schermo fermo su "Connessione…".
   */
  private onGatheringComplete(): void {
    // Nessun candidate di cui si conosca il tipo: non si conclude niente. Una
    // diagnosi sbagliata è peggio di nessuna diagnosi, e chiuderebbe chiamate
    // sane su un browser che il campo `type` non lo espone.
    if (this.localCandidateTypes.size === 0) return
    const raggiungibile =
      this.localCandidateTypes.has('srflx') ||
      this.localCandidateTypes.has('prflx') ||
      this.localCandidateTypes.has('relay')
    this.noPublicPath = !raggiungibile
    if (!this.noPublicPath) return
    // La raccolta è finita senza indirizzo pubblico: il gradino ha già detto
    // tutto quello che aveva da dire, non c'è motivo di aspettare la scadenza.
    if (this.stunRung < STUN_LADDER.length - 1) return this.escalateStun()
    if (this.state === 'connecting' && this.iceRestartTried) {
      this.armConnectTimeout(CONNECT_NO_PATH_GIVEUP_MS)
    }
  }

  /** Segna che il nostro indirizzo è uscito. Non torna mai indietro: un
   *  candidate consegnato al peer non si può richiamare. */
  private markAddressExposed(): void {
    if (this.relayShown.addressExposed) return
    this.emitRelayStatus({ addressExposed: true })
  }

  private emitRelayStatus(patch: Partial<RelayStatus>): void {
    const next: RelayStatus = { ...this.relayShown, ...patch }
    if (next.relayed === this.relayShown.relayed && next.addressExposed === this.relayShown.addressExposed) return
    this.relayShown = next
    this.events.onRelayDecided?.(next)
  }

  private startRelayWatch(): void {
    if (this.relayWatch) return
    // Sondaggio periodico invece che a eventi: `selectedcandidatepairchange`
    // vive su RTCIceTransport, che Safari non espone in modo affidabile, e iOS
    // è proprio dove queste chiamate girano di più.
    this.relayWatch = setInterval(() => void this.refreshRelayIndicator(), RELAY_WATCH_MS)
  }

  private clearRelayWatch(): void {
    if (this.relayWatch) clearInterval(this.relayWatch)
    this.relayWatch = null
  }

  // ── Invio ──────────────────────────────────────────────────────────────────

  private async sendSignal(template: EventTemplate): Promise<void> {
    try {
      const wrap = await (this.deps.wrapSignal ?? createEphemeralWrap)(
        template,
        this.peerPubkey,
        this.deps.loginMethod,
      )
      await this.deps.publishSignal(wrap, this.peerPubkey)
      if (
        template.kind === KIND_CALL_OFFER ||
        template.kind === KIND_CALL_ANSWER ||
        template.kind === KIND_CALL_RENEGOTIATE
      ) {
        this.localDescriptionSent = true
      }
    } catch (e) {
      // Un candidate perso è tollerabile (ICE ne manda molti); una offer o una
      // answer persa no: senza, la chiamata resterebbe a squillare a vuoto.
      if (template.kind === KIND_CALL_CANDIDATE) return
      this.fail(`Segnale non recapitato: ${String(e)}`)
    }
  }

  private flushOutgoingCandidates(): void {
    const queued = this.outgoingCandidateQueue
    this.outgoingCandidateQueue = []
    for (const candidate of queued) {
      void this.sendSignal(
        buildCandidate({ callId: this.callId, recipientPubkey: this.peerPubkey, candidate }),
      )
    }
  }

  /** Applica i candidate accumulati nei due buffer, ora che remoteDescription c'è. */
  private async drainRemoteCandidates(): Promise<void> {
    if (!this.pc?.remoteDescription) return
    const pending = [
      ...takeGlobalCandidates(this.peerPubkey, this.callId),
      ...this.sessionCandidates,
    ]
    this.sessionCandidates = []
    for (const candidate of pending) {
      try {
        await this.pc.addIceCandidate(candidate)
      } catch {
        // Vedi onRemoteCandidate: un candidate scartato non compromette ICE.
      }
    }
  }

  // ── Stato e chiusura ───────────────────────────────────────────────────────

  getState(): CallState {
    return this.state
  }

  isPolite(): boolean {
    return this.polite
  }

  private setState(state: CallState): void {
    if (this.state === state) return
    this.state = state
    // 'connecting' è l'unico stato che nessun evento è garantito di far uscire:
    // ci si entra e ci si può restare per sempre. Gli si dà una scadenza qui,
    // così vale per ogni percorso che ci porta (accept, answer, rinegoziazione).
    if (state === 'connecting') this.armConnectTimeout()
    else this.clearConnectTimeout()
    this.events.onStateChange?.(state)
  }

  private armConnectTimeout(ms: number = CONNECT_RECOVERY_MS): void {
    this.clearConnectTimeout()
    this.connectTimer = setTimeout(() => {
      if (this.state !== 'connecting') return
      // attemptRecovery riapre da sé la finestra: qui non si riarma nulla.
      if (!this.iceRestartTried) return this.attemptRecovery()
      this.fail(this.connectFailureMessage())
    }, ms)
  }

  private clearConnectTimeout(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.connectTimer = null
  }

  private nowMs(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private armRingTimeout(): void {
    // Difesa in profondità: armare un timer su una sessione già chiusa
    // produrrebbe, sessanta secondi dopo, un 25053 per una chiamata che non è
    // mai esistita.
    if (this.ended) return
    this.clearRingTimeout()
    this.ringTimer = setTimeout(() => {
      // Scaduto lo squillo lato CHIAMATO non si manda nulla: un hangup direbbe al
      // chiamante che eravamo raggiungibili ma non abbiamo risposto. Il chiamante
      // ha il proprio timeout dello stesso valore e conclude da solo.
      if (this.direction === 'out') {
        void this.sendSignal(buildHangup({ callId: this.callId, recipientPubkey: this.peerPubkey }))
      }
      this.end('timeout')
    }, RING_TIMEOUT_MS)
  }

  private clearRingTimeout(): void {
    if (this.ringTimer) clearTimeout(this.ringTimer)
    this.ringTimer = null
  }

  /**
   * Prepara subito un 25053 e lo rinfresca a intervalli finche' la chiamata vive.
   * Fallire non e' un errore: significa solo che una chiusura improvvisa tornera'
   * a costare al peer l'attesa del timeout ICE, come prima di questo codice.
   */
  private startHangupArming(): void {
    void this.armHangup()
    if (this.armTimer) return
    // Il RI-armo periodico solo per le chiavi locali.
    //
    // Con nip07 o nip46 la firma non e' gratis: passa da un signer remoto, in
    // coda con i segnali veri della chiamata. Un'estensione puo' chiedere
    // conferma a ogni firma, e un bunker vuole un round trip di rete. Rifirmare
    // un saluto ogni minuto, su una chiamata che magari e' silenziosa da un
    // quarto d'ora, sarebbe rumore nuovo che l'utente vede, e potrebbe
    // ritardare un candidate o una rinegoziazione, che invece contano.
    //
    // Il saluto viene comunque armato UNA volta alla connessione anche per
    // loro: li' la chiamata sta gia' firmando offer, answer e i candidate, e
    // una firma in piu' non si nota. Su una chiamata molto lunga quel saluto
    // invecchia, e se un relay lo scarta si ricade sul timeout ICE del peer - 
    // cioe' esattamente il comportamento che c'era prima di questo codice.
    if (isRemoteLogin(this.deps.loginMethod)) return
    this.armTimer = setInterval(() => void this.armHangup(), HANGUP_REARM_MS)
  }

  private async armHangup(): Promise<void> {
    if (this.ended) return
    try {
      const wrap = await (this.deps.wrapSignal ?? createEphemeralWrap)(
        buildHangup({ callId: this.callId, recipientPubkey: this.peerPubkey }),
        this.peerPubkey,
        this.deps.loginMethod,
      )
      // Ricontrollato DOPO l'await: nel frattempo la chiamata puo' essere finita
      // per la via normale, e un saluto armato in ritardo verrebbe spedito da
      // takeArmedHangup a chiamata gia' chiusa.
      if (!this.ended) this.armedHangup = wrap
    } catch {
      // Nessun saluto pronto: si ricade sul comportamento precedente.
    }
  }

  private clearHangupArming(): void {
    if (this.armTimer) clearInterval(this.armTimer)
    this.armTimer = null
    // Anche il saluto pronto va buttato. Chiusa la chiamata per la via normale
    // il peer e' gia' stato avvisato, e lasciarlo qui farebbe spedire un secondo
    // 25053 al primo teardown, innocuo per l'altro, ma e' traffico che dice
    // "questa chiamata e' finita" quando lo aveva gia' saputo.
    this.armedHangup = null
  }

  /**
   * Consegna il saluto pronto, una volta sola.
   *
   * Chi lo prende si impegna a spedirlo: azzerarlo qui evita che una seconda
   * chiusura, teardown dopo pagehide, per esempio, lo rimandi.
   */
  takeArmedHangup(): Event | null {
    const wrap = this.armedHangup
    this.armedHangup = null
    return wrap
  }

  private clearDisconnectTimer(): void {
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer)
    this.disconnectTimer = null
    if (this.disconnectRecoveryTimer) clearTimeout(this.disconnectRecoveryTimer)
    this.disconnectRecoveryTimer = null
  }

  // ── Sorveglianza del microfono ─────────────────────────────────────────────

  private registraVisibilita(): void {
    if (typeof document === 'undefined') return
    document.addEventListener('visibilitychange', this.micVisibilityHandler)
  }

  private rimuoviVisibilita(): void {
    if (typeof document === 'undefined') return
    document.removeEventListener('visibilitychange', this.micVisibilityHandler)
  }

  /**
   * Sorveglia la traccia microfono: se il sistema la interrompe, la si riprende.
   *
   * IL GUASTO, per esteso, perché non è intuitivo e non si vede. Quando
   * l'ingresso audio smette di consegnare campioni — telefono bloccato, schermo
   * spento, un'altra app che prende il dispositivo — Chrome aspetta 12 secondi,
   * poi ferma la sorgente, porta la traccia in stato `ended` e spara l'evento
   * (chromium:722335). Da lì in poi il sender spedisce silenzio: la chiamata
   * sembra viva, chi ci ascolta non sente più niente, e senza questo handler
   * nessuno se ne accorgeva. Il caso è stato segnalato in uso reale: schermo
   * spento, l'altra persona smette di sentire finché non lo si riaccende.
   *
   * La traccia NON si può resuscitare: serve una nuova getUserMedia, e il
   * `replaceTrack` sul sender la sostituisce senza rinegoziare.
   */
  private sorvegliaMicrofono(track: MediaStreamTrack): void {
    const segnala = () => {
      this.micDaRecuperare = true
      this.micTentativi = 0
      void this.recuperaMicrofono()
    }
    track.onended = segnala
    // `muted` è il gemello morbido di `ended`: la sorgente non sta fornendo
    // dati ma non è ancora stata chiusa. Qui si prova subito, perché i 12
    // secondi di silenzio li sente l'altra persona; se invece la traccia torna
    // da sola, `onunmute` annulla il recupero.
    track.onmute = segnala
    track.onunmute = () => {
      this.micDaRecuperare = false
      this.micTentativi = 0
    }
  }

  /**
   * Riprende il microfono e lo rimette al posto della traccia morta.
   *
   * Con la pagina nascosta non si tenta: il browser non concede il dispositivo
   * (o lo concede per toglierlo subito), e ogni tentativo sarebbe una richiesta
   * inutile. Si aspetta il ritorno in primo piano, che è già registrato.
   */
  private async recuperaMicrofono(): Promise<void> {
    if (this.ended || !this.pc || !this.localStream || this.micRecovering) return
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return

    const vecchia = this.localStream.getAudioTracks()[0]
    // La sorgente può essersi ripresa da sola: `muted` rientra e la traccia
    // ricomincia a consegnare campioni. Sostituirla allora significherebbe
    // chiedere il dispositivo senza motivo — su Android con l'indicatore di
    // privacy che ricompare — per rimettere al suo posto una traccia identica.
    if (vecchia && vecchia.readyState === 'live' && !vecchia.muted) {
      this.micDaRecuperare = false
      return
    }
    if (this.micTentativi >= MIC_TENTATIVI_MAX) return
    this.micTentativi++
    this.micRecovering = true
    try {
      const media = this.deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c))
      let stream: MediaStream
      try {
        // Solo audio: richiedere anche il video riaccenderebbe la fotocamera di
        // nascosto, che è l'ultima cosa che deve succedere qui.
        stream = await media({ audio: true })
      } catch (e) {
        // Non si abbatte la chiamata: si continua a ricevere, e il messaggio
        // dice cosa è successo. Peggio di una voce interrotta c'è solo una
        // chiamata chiusa per colpa di un accessorio.
        const messaggio = mediaErrorMessage(e, {
          a: 'calls.media.toMic',
          il: 'calls.media.theMic',
          rimedio: RIMEDIO_IN_CHIAMATA,
        })
        this.events.onError?.(t('calls.error.micLost', { reason: messaggio ?? String(e) }))
        this.programmaRitentativo()
        return
      }

      const nuova = stream.getAudioTracks()[0]
      // La sessione può essere finita mentre il permesso era sullo schermo: la
      // stessa trappola già chiusa in openMedia, e qui lascerebbe un microfono
      // acceso su una chiamata che non c'è più.
      if (!nuova || this.ended || !this.pc || !this.localStream) {
        for (const tr of stream.getTracks()) tr.stop()
        return
      }

      nuova.enabled = !this.micMuted
      if (this.audioSender) {
        await this.audioSender.replaceTrack(nuova)
      } else {
        this.audioSender = this.pc.addTrack(nuova, this.localStream)
      }
      // La vecchia è morta: si toglie dallo stream (la UI locale mostra quello)
      // e si ferma, per non lasciare un secondo microfono aperto.
      if (vecchia) {
        this.localStream.removeTrack(vecchia)
        vecchia.stop()
      }
      this.localStream.addTrack(nuova)
      this.sorvegliaMicrofono(nuova)
      this.micDaRecuperare = false
      this.micTentativi = 0
    } finally {
      this.micRecovering = false
    }
  }

  /** Riprova fra poco, una volta sola per volta. */
  private programmaRitentativo(): void {
    if (this.ended || this.micRetryTimer) return
    this.micRetryTimer = setTimeout(() => {
      this.micRetryTimer = null
      void this.recuperaMicrofono()
    }, MIC_RETRY_MS)
  }

  private clearMicRetry(): void {
    if (this.micRetryTimer) clearTimeout(this.micRetryTimer)
    this.micRetryTimer = null
  }

  /** Perché la chiamata non si è agganciata, per quel poco che se ne sa. */
  private connectFailureMessage(): string {
    return t(this.noPublicPath ? 'calls.error.noPublicPath' : 'calls.error.connectionNotEstablished')
  }

  private fail(message: string): void {
    this.events.onError?.(message)
    this.end('failed')
  }

  /** Chiude la sessione. Idempotente: hangup locale e remoto possono incrociarsi. */
  end(reason: CallEndReason): void {
    if (this.ended) return
    this.ended = true
    this.clearRingTimeout()
    this.clearDisconnectTimer()
    this.clearConnectTimeout()
    this.clearStunEscalation()
    this.clearRelayWatch()
    this.clearTurnRenewal()
    this.clearHangupArming()
    // La sorveglianza del microfono muore con la sessione: un listener che
    // sopravvive terrebbe in vita la sessione intera (e il suo microfono) anche
    // dopo la chiusura, perché la closure tiene `this`.
    this.clearMicRetry()
    this.rimuoviVisibilita()
    this.audioSender = null

    const answered = this.connectedAt > 0
    const durationSec = answered ? Math.max(0, Math.round((this.nowMs() - this.connectedAt) / 1000)) : 0

    for (const track of this.localStream?.getTracks() ?? []) track.stop()
    this.localStream = null
    this.remoteStream = null
    // I candidate ancora in coda per questa chiamata non servono più a nessuno.
    takeGlobalCandidates(this.peerPubkey, this.callId)
    this.sessionCandidates = []
    try {
      this.pc?.close()
    } catch {
      // Già chiusa.
    }
    this.pc = null

    this.setState('ended')
    this.events.onEnded?.({
      callId: this.callId,
      reason,
      durationSec,
      relayUsed: this.relayForced || this.relayDetected,
      addressExposed: this.relayShown.addressExposed,
      answered,
      videoEverActive: this.videoEverActive,
    })
  }
}
