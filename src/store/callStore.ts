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
import { parseSignal, buildReject, KIND_CALL_OFFER, KIND_CALL_CANDIDATE, type CallSignal, type CallType } from '../lib/calls/nipAC'
import { createEphemeralWrap } from '../lib/calls/ephemeralWrap'
import { resolveIceServers } from '../lib/calls/iceServers'
import {
  CallSession,
  bufferCandidateGlobally,
  losesGlare,
  type CallState,
  type CallDirection,
  type CallEndInfo,
} from '../lib/calls/callSession'
import { buildCallRecord, outcomeFor } from '../lib/calls/callHistory'
import { saveCallRecord } from '../lib/db/database'
import { startRing, stopRing } from '../lib/calls/ringtone'
import {
  showIncomingCallNotification,
  closeCallNotification,
  showMissedCallNotification,
} from '../lib/notifications/notificationManager'
import { useNicknameStore } from './nicknameStore'
import { useProfileStore } from './profileStore'
import { resolveDisplayName } from '../lib/displayName'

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
  cameraOff: boolean
  /** Il media sta passando (o è forzato a passare) dal TURN. */
  relayActive: boolean
  error: string | null
  endedNotice: CallEndedNotice | null

  configure: (config: CallConfig) => void
  startCall: (peerPubkey: string, callType: CallType) => Promise<void>
  accept: () => Promise<void>
  reject: () => Promise<void>
  hangup: () => Promise<void>
  toggleMic: () => void
  toggleCamera: () => void
  dismissError: () => void
  /** Entry point dei kind:21059 in arrivo dai relay. Non lancia mai. */
  handleWrap: (wrap: Event) => Promise<void>
  /** Chiude tutto: logout, cambio identità, unmount del layout. */
  teardown: () => void
}

let config: CallConfig | null = null
/** Timer del banner di esito, fuori dallo store: non è stato di rendering. */
let endedNoticeTimer: ReturnType<typeof setTimeout> | null = null
/** Inizio dello squillo, per lo storico: la sessione conosce solo la durata connessa. */
let startedAt = 0

const IDLE = {
  session: null,
  status: 'idle' as CallState,
  peerPubkey: null,
  direction: null,
  callType: null,
  localStream: null,
  remoteStream: null,
  micMuted: false,
  cameraOff: false,
  relayActive: false,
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

  function sessionDeps(peerPubkey: string) {
    if (!config) throw new Error('callStore non configurato')
    const cfg = config
    return {
      selfPubkey: cfg.selfPubkey,
      loginMethod: cfg.loginMethod,
      publishSignal: cfg.publishSignal,
      resolveIce: () => resolveIceServers(cfg.loginMethod),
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

  function sessionEvents(peerPubkey: string, direction: CallDirection, callType: CallType) {
    return {
      onStateChange: (status: CallState) => {
        // Squilla solo mentre si squilla. 'connecting' arriva appena l'utente
        // accetta (o appena l'altro risponde): da lì in poi il silenzio è la
        // conferma che qualcosa è successo.
        if (status !== 'incoming' && status !== 'offering') silenzia()
        set({ status })
      },
      onLocalStream: (localStream: MediaStream) => set({ localStream }),
      onRemoteStream: (remoteStream: MediaStream) => set({ remoteStream }),
      onError: (error: string) => set({ error }),
      onEnded: (info: CallEndInfo) => {
        silenzia()
        // Chiamata persa: è l'unico esito su cui l'utente potrebbe voler agire,
        // e senza notifica non ne saprebbe mai nulla (nessuna traccia visibile
        // se la tab era in secondo piano).
        if (direction === 'in' && outcomeFor(direction, info.reason, info.answered) === 'missed') {
          showMissedCallNotification(peerName(peerPubkey), peerPubkey)
        }
        set({ ...IDLE, relayActive: false, endedNotice: { peerPubkey, reason: info.reason, durationSec: info.durationSec } })

        if (endedNoticeTimer) clearTimeout(endedNoticeTimer)
        endedNoticeTimer = setTimeout(() => set({ endedNotice: null }), ENDED_NOTICE_MS)

        // Il callId arriva dentro info, non dallo stato: una sessione può
        // concludersi PRIMA di finire nello store (il primo publish fallisce
        // durante startOutgoing), e quella chiamata deve lasciare traccia comunque.
        void saveCallRecord(
          buildCallRecord({
            callId: info.callId,
            peerPubkey,
            direction,
            media: callType,
            startedAt: startedAt || Math.floor(Date.now() / 1000),
            end: info,
          }),
        // Lo storico è un di più: se IndexedDB rifiuta la scrittura non deve
        // sporcare la UI di una chiamata appena conclusa correttamente.
        ).catch(() => undefined)
      },
    }
  }

  return {
    ...IDLE,
    error: null,
    endedNotice: null,

    configure: (next) => {
      config = next
    },

    startCall: async (peerPubkey, requestedType) => {
      if (!config || get().session) return
      // Il pulsante video non compare se le videochiamate sono spente, ma il
      // gate sta anche qui: e' lo stato delle impostazioni a decidere se la
      // fotocamera puo' essere richiesta, non la UI.
      const callType: CallType =
        requestedType === 'video' && useSettingsStore.getState().videoCallsEnabled ? 'video' : 'voice'
      startedAt = Math.floor(Date.now() / 1000)
      try {
        const deps = sessionDeps(peerPubkey)
        const session = await CallSession.startOutgoing(
          deps,
          sessionEvents(peerPubkey, 'out', callType),
          peerPubkey,
          callType,
        )
        set({
          session,
          peerPubkey,
          direction: 'out',
          callType,
          status: session.getState(),
          relayActive: deps.forceRelay(),
        })
        startRing('outgoing')
      } catch (e) {
        // Il caso di gran lunga più frequente è il permesso microfono/fotocamera
        // negato: va detto, non ingoiato.
        silenzia()
        set({ ...IDLE, error: `Impossibile avviare la chiamata: ${String(e)}` })
      }
    },

    accept: async () => {
      const { session, peerPubkey } = get()
      if (!session || !peerPubkey || !config) return
      // Rispecchia la decisione vera (toggle globale OPPURE sconosciuto), non il
      // solo toggle: altrimenti l'indicatore in chiamata mentirebbe proprio nel
      // caso in cui il relay è stato attivato in automatico.
      set({ relayActive: sessionDeps(peerPubkey).forceRelay() })
      await session.accept()
    },

    reject: async () => {
      await get().session?.reject()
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

    toggleCamera: () => {
      const { session, cameraOff } = get()
      if (!session) return
      session.setCameraEnabled(cameraOff)
      set({ cameraOff: !cameraOff })
    },

    dismissError: () => set({ error: null }),

    handleWrap: async (wrap) => {
      if (!config) return

      // Chiamate spente: si ignora e basta. NON si manda un reject — un 25054
      // confermerebbe al mittente che siamo online, che è proprio l'informazione
      // che spegnere le chiamate deve negare.
      if (!useSettingsStore.getState().callsEnabled) return

      let signal: CallSignal
      try {
        const inner = await unwrapEphemeral(wrap, config.loginMethod)
        signal = parseSignal(inner, config.selfPubkey)
      } catch {
        // Wrap non nostro, malformato, scaduto o firmato male: chiunque può
        // spedircene, quindi è normale amministrazione e non un errore da mostrare.
        return
      }

      if (useBlockStore.getState().isBlocked(config.selfPubkey, signal.senderPubkey)) return

      // Solo dalla rubrica: si ignora in silenzio, come per le chiamate spente.
      // Un reject direbbe a uno sconosciuto che siamo online, che è esattamente
      // l'informazione che questo filtro esiste per negare.
      if (
        useSettingsStore.getState().callsAllowFrom === 'contacts' &&
        !inRubrica(config.selfPubkey, signal.senderPubkey)
      ) {
        return
      }

      const current = get().session

      // Segnale della chiamata in corso: instradamento diretto.
      if (current && signal.callId === current.callId && signal.senderPubkey === current.peerPubkey) {
        await current.handleSignal(signal)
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
      // Ogni altro kind fuori contesto (hangup di una chiamata già chiusa, answer
      // duplicato) non ha destinatario: si scarta.
    },

    teardown: () => {
      silenzia()
      get().session?.end('hangup-local')
      if (endedNoticeTimer) clearTimeout(endedNoticeTimer)
      endedNoticeTimer = null
      config = null
      set({ ...IDLE, error: null, endedNotice: null })
    },
  }

  /** Offer che non appartiene alla sessione corrente: nuova chiamata, occupato, o glare. */
  async function handleForeignOffer(signal: CallSignal, current: CallSession | null): Promise<void> {
    if (!current) {
      startedAt = Math.floor(Date.now() / 1000)
      // Videochiamata in arrivo con il video spento in Impostazioni: si risponde
      // come chiamata vocale invece di rifiutare. Rifiutare punirebbe chi chiama
      // per una preferenza nostra; cosi' la chiamata si fa, la fotocamera non
      // viene mai richiesta e il video remoto non viene mostrato.
      const callType: CallType =
        signal.callType === 'video' && useSettingsStore.getState().videoCallsEnabled ? 'video' : 'voice'
      const session = CallSession.fromIncomingOffer(
        sessionDeps(signal.senderPubkey),
        sessionEvents(signal.senderPubkey, 'in', callType),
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
      showIncomingCallNotification(peerName(signal.senderPubkey), callType === 'video')
      return
    }

    // Offer incrociate con lo STESSO peer mentre stavamo chiamando lui: è il
    // glare. Vince la pubkey più alta. Perdendo, la nostra chiamata si chiude e
    // si accetta la sua come entrante; vincendo, la sua si rifiuta e la nostra
    // prosegue — sarà lui a fare lo stesso ragionamento al contrario.
    const stessoPeer = signal.senderPubkey === current.peerPubkey
    const stavamoChiamando = current.getState() === 'offering'
    if (stessoPeer && stavamoChiamando && losesGlare(config!.selfPubkey, signal.senderPubkey)) {
      current.end('glare-lost')
      await handleForeignOffer(signal, null)
      return
    }

    // Occupato con un'altra chiamata: rifiuto esplicito. Qui il 25054 è corretto —
    // l'utente ha già una chiamata in corso, quindi il fatto di essere online non
    // è un'informazione che stiamo proteggendo.
    await rejectWithoutSession(signal.senderPubkey, signal.callId)
  }
})
