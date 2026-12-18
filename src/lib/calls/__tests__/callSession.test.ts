import { useLocaleStore } from '../../../store/localeStore'
import { t } from '../../../i18n'
// Macchina a stati delle chiamate. Copre gli stessi gruppi di casi dei test
// vector della spec: stati (S), buffering dei candidate (B), rinegoziazione e
// glare (R). WebRTC e i media sono iniettati come finti, qui si verifica la
// logica, non il browser.
//
// Il test più importante del file è "non crea PeerConnection prima dell'accept":
// è l'invariante che impedisce a chiunque conosca un npub di scoprire l'IP del
// destinatario chiamando e riagganciando subito.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Event, EventTemplate } from 'nostr-tools'
import {
  CallSession,
  losesGlare,
  bufferCandidateGlobally,
  takeGlobalCandidates,
  resetGlobalCandidateBuffer,
  RING_TIMEOUT_MS,
  ICE_DISCONNECT_RECOVERY_MS,
  ICE_DISCONNECT_GRACE_MS,
  ICE_RECOVERY_COOLDOWN_MS,
  CONNECT_RECOVERY_MS,
  CONNECT_GIVEUP_MS,
  CONNECT_NO_PATH_GIVEUP_MS,
  STUN_ESCALATION_MS,
  type CallSessionDeps,
  type CallSessionEvents,
  type CallEndInfo,
  type RelayStatus,
} from '../callSession'
import {
  KIND_CALL_OFFER,
  KIND_CALL_ANSWER,
  KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP,
  KIND_CALL_REJECT,
  KIND_CALL_RENEGOTIATE,
  type CallSignal,
} from '../nipAC'
import { STUN_LADDER, type IceConfig } from '../iceServers'
import { FakePeerConnection, fakeStream, SDP_OFFER, SDP_ANSWER } from './fakeWebrtc'

// Pubkey scelte per il glare: ALTA > BASSA in ordine lessicografico, quindi
// losesGlare(BASSA, ALTA) === true (chi ha la pubkey più bassa cede).
const BASSA = '1'.repeat(64)
const ALTA = 'f'.repeat(64)

const CALL_ID = '550e8400-e29b-41d4-a716-446655440000'

interface Harness {
  deps: CallSessionDeps
  events: CallSessionEvents
  sent: EventTemplate[]
  pcs: FakePeerConnection[]
  mediaCalls: MediaStreamConstraints[]
  ended: CallEndInfo[]
  states: string[]
  errors: string[]
  /** Ogni valore che l'indicatore di relay ha mostrato, in ordine. */
  relayStates: RelayStatus[]
}

function harness(over: Partial<{ selfPubkey: string; peerPubkey: string; hasRelay: boolean; forceRelay: boolean }> = {}): Harness {
  const sent: EventTemplate[] = []
  const pcs: FakePeerConnection[] = []
  const mediaCalls: MediaStreamConstraints[] = []
  const ended: CallEndInfo[] = []
  const states: string[] = []
  const errors: string[] = []

  const ice: IceConfig = {
    iceServers: [{ urls: ['stun:esempio:3478'] }, ...(over.hasRelay ? [{ urls: ['turn:esempio:3478'] }] : [])],
    hasRelay: over.hasRelay ?? false,
    source: 'stun-only',
    expiresAt: Date.now() + 60_000,
  }

  const deps: CallSessionDeps = {
    selfPubkey: over.selfPubkey ?? BASSA,
    loginMethod: 'generated',
    publishSignal: async () => undefined,
    resolveIce: async () => ice,
    forceRelay: () => over.forceRelay ?? false,
    createPeerConnection: (config) => {
      const pc = new FakePeerConnection(config)
      pcs.push(pc)
      return pc as unknown as RTCPeerConnection
    },
    getUserMedia: async (constraints) => {
      mediaCalls.push(constraints)
      return fakeStream(!!constraints.video)
    },
    // Non passa dal crypto worker: qui interessa COSA si manda, non come si cifra.
    wrapSignal: async (template) => {
      sent.push(template)
      return { id: 'x', kind: 21059 } as unknown as Event
    },
  }

  const relayStates: RelayStatus[] = []

  const events: CallSessionEvents = {
    onStateChange: (s) => states.push(s),
    onEnded: (info) => ended.push(info),
    onError: (m) => errors.push(m),
    onRelayDecided: (v) => relayStates.push(v),
  }

  return { deps, events, sent, pcs, mediaCalls, ended, states, errors, relayStates }
}

const signal = (over: Partial<CallSignal> & Pick<CallSignal, 'kind'>): CallSignal => ({
  callId: CALL_ID,
  senderPubkey: ALTA,
  recipientPubkey: BASSA,
  createdAt: Math.floor(Date.now() / 1000),
  ...over,
}) as CallSignal

const incomingOffer = (over: Partial<CallSignal> = {}) =>
  signal({ kind: KIND_CALL_OFFER, sdp: SDP_OFFER, callType: 'voice', ...over })

// Per le chiamate in USCITA il call-id lo genera la sessione: un segnale costruito
// con la costante CALL_ID verrebbe scartato dal filtro di handleSignal, ed è
// esattamente quello che deve succedere (i segnali di altre chiamate si ignorano).
const forSession = (s: CallSession, over: Partial<CallSignal> & Pick<CallSignal, 'kind'>): CallSignal =>
  signal({ ...over, callId: s.callId, senderPubkey: s.peerPubkey })

beforeEach(() => resetGlobalCandidateBuffer())
afterEach(() => vi.useRealTimers())

describe('glare, confronto di pubkey', () => {
  it('cede chi ha la pubkey più bassa (vince la più alta, come da spec)', () => {
    expect(losesGlare(BASSA, ALTA)).toBe(true)
    expect(losesGlare(ALTA, BASSA)).toBe(false)
  })
})

describe('chiamata in uscita', () => {
  it('pubblica un 25050 con call-type e passa in "offering"', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'video')
    expect(s.getState()).toBe('offering')
    expect(h.sent[0].kind).toBe(KIND_CALL_OFFER)
    expect(h.sent[0].content).toBe(SDP_OFFER)
    expect(h.sent[0].tags.find((t) => t[0] === 'call-type')?.[1]).toBe('video')
    expect(h.mediaCalls[0]).toEqual({ audio: true, video: true })
  })

  it('una chiamata voce non chiede la fotocamera', async () => {
    const h = harness()
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.mediaCalls[0]).toEqual({ audio: true, video: false })
  })

  it('accoda i candidate locali prodotti prima che l\'offer sia partita, poi li invia', async () => {
    const h = harness()
    // Il publish dell'offer è lento: i candidate arrivano nel frattempo.
    let sbloccaOfferta: () => void = () => {}
    h.deps.publishSignal = () => new Promise<void>((r) => (sbloccaOfferta = r))

    const promessa = CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await vi.waitFor(() => expect(h.pcs.length).toBe(1))
    h.pcs[0].onicecandidate?.({ candidate: { candidate: 'c1' } })

    // L'offer non è ancora partita: nessun 25052 pubblicato.
    expect(h.sent.filter((e) => e.kind === KIND_CALL_CANDIDATE)).toHaveLength(0)

    h.deps.publishSignal = async () => undefined
    sbloccaOfferta()
    await promessa
    expect(h.sent.filter((e) => e.kind === KIND_CALL_CANDIDATE)).toHaveLength(1)
  })

  it('un answer valido porta a "connecting" e applica i candidate accumulati', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    // Candidate arrivato prima dell'answer: la remoteDescription non c'è ancora.
    await s.handleSignal(forSession(s, { kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'c1' } }))
    expect(h.pcs[0].addedCandidates).toHaveLength(0)

    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    expect(s.getState()).toBe('connecting')
    expect(h.pcs[0].addedCandidates).toHaveLength(1)
  })

  it('se l\'offer non raggiunge nessun relay, NON restituisce una sessione morta', async () => {
    const h = harness()
    h.deps.publishSignal = async () => {
      throw new Error('nessun relay ha accettato')
    }

    await expect(CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')).rejects.toThrow()
    // Chiusa una volta sola, e senza il 25053 fantasma del timeout di squillo:
    // il timer non deve nemmeno essere armato su una sessione già finita.
    expect(h.ended).toHaveLength(1)
    expect(h.ended[0].reason).toBe('failed')
  })

  it('ignora un answer che arriva fuori stato (doppio invio)', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    const primo = h.pcs[0].remoteDescription
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: 'v=0\r\ns=altro\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=rtpmap:111 opus/48000/2\r\n' }))
    expect(h.pcs[0].remoteDescription).toBe(primo)
  })
})

describe('chiamata entrante, nessuna traccia prima dell\'accept', () => {
  it('NON crea PeerConnection e NON chiede i permessi mentre squilla', () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    expect(s.getState()).toBe('incoming')
    expect(h.pcs).toHaveLength(0)
    expect(h.mediaCalls).toHaveLength(0)
    expect(h.sent).toHaveLength(0)
  })

  it('rifiutare manda un 25054 e non crea comunque nessuna PeerConnection', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.reject()
    expect(h.sent.map((e) => e.kind)).toEqual([KIND_CALL_REJECT])
    expect(h.pcs).toHaveLength(0)
    expect(h.ended[0].reason).toBe('rejected-local')
    expect(h.ended[0].answered).toBe(false)
  })

  it('accettare crea la PeerConnection, applica l\'offer e manda un 25051', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    expect(h.pcs).toHaveLength(1)
    expect(h.pcs[0].remoteDescription).toEqual({ type: 'offer', sdp: SDP_OFFER })
    expect(h.sent.map((e) => e.kind)).toEqual([KIND_CALL_ANSWER])
    expect(s.getState()).toBe('connecting')
  })

  it('un hangup del chiamante mentre squilla chiude senza rispondere', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.handleSignal(signal({ kind: KIND_CALL_HANGUP }))
    expect(h.ended[0].reason).toBe('hangup-remote')
    expect(h.sent).toHaveLength(0)
  })
})

describe('buffering dei candidate', () => {
  it('i candidate arrivati mentre squilla finiscono nel buffer globale e si applicano all\'accept', async () => {
    const h = harness()
    // Arrivano PRIMA che esista una sessione: è il livello sopra a bufferizzarli.
    bufferCandidateGlobally(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'c1' } }))
    bufferCandidateGlobally(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'c2' } }))

    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    expect(h.pcs[0].addedCandidates.map((c) => c.candidate)).toEqual(['c1', 'c2'])
  })

  it('il buffer globale è per (mittente, call-id) e si svuota alla lettura', () => {
    bufferCandidateGlobally(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'c1' } }))
    expect(takeGlobalCandidates(ALTA, CALL_ID)).toHaveLength(1)
    expect(takeGlobalCandidates(ALTA, CALL_ID)).toHaveLength(0)
    expect(takeGlobalCandidates('altro', CALL_ID)).toHaveLength(0)
  })

  it('il buffer globale ha un tetto: uno sconosciuto non può farci crescere la memoria', () => {
    for (let i = 0; i < 200; i++) {
      bufferCandidateGlobally(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: `c${i}` } }))
    }
    expect(takeGlobalCandidates(ALTA, CALL_ID).length).toBeLessThanOrEqual(64)
  })

  it('le voci vecchie del buffer globale scadono', () => {
    const t0 = 1_000_000
    bufferCandidateGlobally(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'vecchio' } }), t0)
    // Una scrittura successiva molto dopo fa la pulizia delle voci scadute.
    bufferCandidateGlobally(
      { ...signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'nuovo' } }), senderPubkey: 'altro' },
      t0 + 120_000,
    )
    expect(takeGlobalCandidates(ALTA, CALL_ID)).toHaveLength(0)
  })

  it('i candidate arrivati dopo la PeerConnection ma prima della remoteDescription si applicano dopo', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    // accept() è in volo: si simula l'ordine reale mandando il candidate prima.
    await s.handleSignal(signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'sess' } }))
    await s.accept()
    expect(h.pcs[0].addedCandidates.map((c) => c.candidate)).toContain('sess')
  })

  it('un candidate rifiutato dalla PeerConnection non abbatte la chiamata', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].addIceCandidate = async () => {
      throw new Error('candidate non valido')
    }
    await s.handleSignal(forSession(s, { kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'rotto' } }))
    expect(h.ended).toHaveLength(0)
    expect(s.getState()).toBe('connecting')
  })
})

describe('rinegoziazione e collisione di offer', () => {
  it('risponde a un 25055 con un 25051 sullo stesso call-id', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.sent.length = 0

    await s.handleSignal(forSession(s, { kind: KIND_CALL_RENEGOTIATE, sdp: SDP_OFFER }))
    expect(h.sent.map((e) => e.kind)).toEqual([KIND_CALL_ANSWER])
    expect(h.sent[0].tags.find((t) => t[0] === 'call-id')?.[1]).toBe(s.callId)
  })

  it('con pubkey più bassa fa rollback e accetta l\'offer dell\'altro', async () => {
    const h = harness({ selfPubkey: BASSA })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(s.isPolite()).toBe(true)
    // signalingState è 'have-local-offer': collisione.
    await s.handleSignal(forSession(s, { kind: KIND_CALL_RENEGOTIATE, sdp: SDP_OFFER }))
    expect(h.pcs[0].rollbacks).toBe(1)
    expect(h.sent.some((e) => e.kind === KIND_CALL_ANSWER)).toBe(true)
  })

  it('con pubkey più alta ignora l\'offer in collisione e non fa rollback', async () => {
    const h = harness({ selfPubkey: ALTA })
    const s = await CallSession.startOutgoing(h.deps, h.events, BASSA, 'voice')
    expect(s.isPolite()).toBe(false)
    h.sent.length = 0
    await s.handleSignal(forSession(s, { kind: KIND_CALL_RENEGOTIATE, sdp: SDP_OFFER }))
    expect(h.pcs[0].rollbacks).toBe(0)
    expect(h.sent).toHaveLength(0)
  })
})

describe('stato ICE', () => {
  it('connected fa partire il conteggio della durata', async () => {
    const h = harness()
    let t = 1_000_000
    h.deps.now = () => t
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].setIceState('connected')
    expect(s.getState()).toBe('connected')
    t += 42_000
    await s.hangup()
    expect(h.ended[0]).toMatchObject({ answered: true, durationSec: 42, reason: 'hangup-local' })
  })

  it('un fallimento ICE tenta un ICE restart prima di arrendersi', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.sent.length = 0

    h.pcs[0].setIceState('failed')
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
    expect(h.ended).toHaveLength(0)

    h.pcs[0].setIceState('failed')
    expect(h.ended[0].reason).toBe('failed')
  })
})

describe('modalità "sempre relay"', () => {
  it('con TURN disponibile forza iceTransportPolicy: relay', async () => {
    const h = harness({ forceRelay: true, hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.pcs[0].config.iceTransportPolicy).toBe('relay')
  })

  it('senza TURN NON forza relay: con policy relay e zero server ICE non parte nulla', async () => {
    const h = harness({ forceRelay: true, hasRelay: false })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.pcs[0].config.iceTransportPolicy).toBe('all')
  })

  it('la chiamata forzata su relay viene registrata come tale nello storico', async () => {
    const h = harness({ forceRelay: true, hasRelay: true })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.hangup()
    expect(h.ended[0].relayUsed).toBe(true)
  })
})

describe('il relay lo mette chi chiama', () => {
  const turnUrls = (pc: FakePeerConnection) =>
    (pc.config.iceServers ?? []).flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls])).filter((u) => /^turns?:/.test(u))

  it('chi chiama parte CON il TURN in configurazione', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(turnUrls(h.pcs[0])).toHaveLength(1)
  })

  it('chi risponde parte SENZA TURN: un solo relay nella coppia, e si sa di chi è', async () => {
    const h = harness({ hasRelay: true })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    expect(turnUrls(h.pcs[0])).toHaveLength(0)
    // Lo STUN resta: serve comunque a scoprire il proprio indirizzo pubblico.
    expect(h.pcs[0].config.iceServers?.length).toBeGreaterThan(0)
  })

  it('chi risponde con "sempre relay" il TURN ce l\'ha: la sua privacy viene prima', async () => {
    const h = harness({ hasRelay: true, forceRelay: true })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    expect(turnUrls(h.pcs[0]).length).toBeGreaterThan(0)
    expect(h.pcs[0].config.iceTransportPolicy).toBe('relay')
  })

  it('se ICE fallisce, chi risponde AGGIUNGE il relay e rinegozia', async () => {
    const h = harness({ hasRelay: true })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    h.sent.length = 0
    expect(turnUrls(h.pcs[0])).toHaveLength(0)

    h.pcs[0].setIceState('failed')

    await vi.waitFor(() => expect(h.pcs[0].reconfigured).toBe(1))
    expect(turnUrls(h.pcs[0])).toHaveLength(1)
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
    expect(h.ended).toHaveLength(0)
  })

  it('senza alcun TURN disponibile tenta comunque un ICE restart, poi si arrende', async () => {
    const h = harness({ hasRelay: false })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    h.sent.length = 0

    // Niente relay da aggiungere, ma la rete può essere cambiata: il restart si
    // fa lo stesso invece di chiudere subito.
    h.pcs[0].setIceState('failed')
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
    expect(h.pcs[0].reconfigured).toBe(0)
    expect(h.ended).toHaveLength(0)

    h.pcs[0].setIceState('failed')
    expect(h.ended[0].reason).toBe('failed')
  })

  it('chi chiama, che il relay ce l\'ha già, ritenta con un semplice ICE restart', async () => {
    const h = harness({ hasRelay: true })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.sent.length = 0

    h.pcs[0].setIceState('failed')
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
    expect(h.pcs[0].reconfigured).toBe(0)
  })
})

describe('timeout dello squillo', () => {
  it('in uscita: manda un hangup e chiude con "timeout"', async () => {
    vi.useFakeTimers()
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.sent.length = 0
    vi.advanceTimersByTime(RING_TIMEOUT_MS + 10)
    expect(h.ended[0].reason).toBe('timeout')
    expect(s.getState()).toBe('ended')
    await vi.waitFor(() => expect(h.sent.map((e) => e.kind)).toEqual([KIND_CALL_HANGUP]))
  })

  it('in entrata: chiude SENZA mandare nulla, un hangup direbbe al chiamante che eravamo online', () => {
    vi.useFakeTimers()
    const h = harness()
    CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    vi.advanceTimersByTime(RING_TIMEOUT_MS + 10)
    expect(h.ended[0].reason).toBe('timeout')
    expect(h.sent).toHaveLength(0)
  })
})

describe('chiusura', () => {
  it('ferma le tracce locali e chiude la PeerConnection', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'video')
    const tracce = h.pcs[0].addedTracks as MediaStreamTrack[]
    await s.hangup()
    expect(h.pcs[0].closed).toBe(true)
    for (const t of tracce) expect(t.stop).toHaveBeenCalled()
  })

  it('è idempotente: hangup locale e remoto che si incrociano producono un solo esito', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.hangup()
    await s.handleSignal(forSession(s, { kind: KIND_CALL_HANGUP }))
    await s.hangup()
    expect(h.ended).toHaveLength(1)
  })

  it('ignora i segnali di un\'altra chiamata o di un altro peer', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    // Stesso peer, call-id diverso.
    await s.handleSignal({ ...forSession(s, { kind: KIND_CALL_HANGUP }), callId: 'altra-chiamata-000' })
    // Stesso call-id, mittente diverso: un terzo non può chiudere la nostra chiamata.
    await s.handleSignal({ ...forSession(s, { kind: KIND_CALL_HANGUP }), senderPubkey: '9'.repeat(64) })
    expect(h.ended).toHaveLength(0)
  })
})

// L'unica riga della UI che fa una promessa di privacy verificabile: o è vera in
// ogni istante, o è peggio che non averla.
// "Il media passa dal relay" e "il peer non conosce il mio indirizzo" sono DUE
// fatti diversi. Confonderli ha prodotto un indicatore che certificava
// "indirizzo non rivelato" dopo che i candidate con l'IP erano già stati
// consegnati al peer.
describe('indicatore di relay', () => {
  const ultimo = (h: ReturnType<typeof harness>) => h.relayStates[h.relayStates.length - 1]

  it('parte senza promettere nulla, e segnala il relay quando il percorso lo è davvero', async () => {
    const h = harness({ hasRelay: true })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.relayStates).toEqual([{ relayed: false, addressExposed: false }])

    h.pcs[0].selectedPath = 'relay'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(ultimo(h)).toEqual({ relayed: true, addressExposed: false }))
    expect(s.getState()).toBe('connected')
  })

  it('UN candidate col nostro indirizzo marca l\'esposizione, e il relay non la cancella', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')

    // Policy 'all': il browser produce anche candidate srflx, che portano
    // l'indirizzo pubblico. Spedito quello, non si torna indietro.
    h.pcs[0].onicecandidate?.({ candidate: { candidate: 'c-srflx', type: 'srflx' } })
    await vi.waitFor(() => expect(ultimo(h).addressExposed).toBe(true))

    // ICE ripiega sul relay: il media ci passa, ma l'indirizzo è già uscito.
    h.pcs[0].selectedPath = 'relay'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(ultimo(h)).toEqual({ relayed: true, addressExposed: true }))
  })

  it('con "sempre relay" nessun candidate porta un indirizzo, e si può dirlo', async () => {
    const h = harness({ hasRelay: true, forceRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.pcs[0].config.iceTransportPolicy).toBe('relay')

    // Con quella policy il browser genera SOLO candidate relay.
    h.pcs[0].onicecandidate?.({ candidate: { candidate: 'c-relay', type: 'relay' } })
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(h.pcs[0].iceConnectionState).toBe('connected'))
    expect(ultimo(h)).toEqual({ relayed: true, addressExposed: false })
  })

  it('torna a dire il vero se il percorso cambia in corsa', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].selectedPath = 'relay'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(ultimo(h).relayed).toBe(true))

    h.pcs[0].selectedPath = 'host'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(ultimo(h).relayed).toBe(false))
  })

  it('una coppia relay riuscita ma NON selezionata non conta come protezione', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].extraSucceededRelayPair = true
    h.pcs[0].selectedPath = 'srflx'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(h.pcs[0].iceConnectionState).toBe('connected'))
    expect(ultimo(h).relayed).toBe(false)
  })

  it('senza statistiche utili non inventa un cambio di stato', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].selectedPath = null
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(h.pcs[0].iceConnectionState).toBe('connected'))
    expect(h.relayStates).toEqual([{ relayed: false, addressExposed: false }])
  })

  it('non emette più nulla dopo la fine della chiamata', async () => {
    const h = harness({ hasRelay: true })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].selectedPath = 'relay'
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(ultimo(h).relayed).toBe(true))

    // Un getStats() in volo non deve scrivere l'indicatore di una chiamata che
    // non esiste più.
    s.end('hangup-local')
    const dopo = h.relayStates.length
    h.pcs[0].selectedPath = 'host'
    await new Promise((r) => setTimeout(r, 20))
    expect(h.relayStates).toHaveLength(dopo)
  })

  it('con "sempre relay" è protetto per costruzione, senza bisogno di statistiche', async () => {
    const h = harness({ hasRelay: true, forceRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(h.relayStates).toEqual([{ relayed: true, addressExposed: false }])
    h.pcs[0].selectedPath = null
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(h.pcs[0].iceConnectionState).toBe('connected'))
    expect(h.relayStates).toEqual([{ relayed: true, addressExposed: false }])
  })
})

// Il microfono aperto a chiamata finita è il guasto peggiore di questa classe:
// silenzioso, e contro l'invariante che il file esiste per garantire. Questi
// test guardano le TRACCE, non lo stato.
// Chiunque conosca la nostra pubkey può spedirci 25052 senza che esista alcuna
// chiamata. I tetti non sono cosmetici: sono l'unica cosa fra quel fatto e una
// crescita di memoria proporzionale al ritmo degli invii.
describe('tetti dei buffer dei candidate', () => {
  const candidato = (sender: string, callId: string): CallSignal =>
    ({ ...signal({ kind: KIND_CALL_CANDIDATE, candidate: { candidate: 'c' } }), senderPubkey: sender, callId })

  it('call-id sempre nuovi non fanno crescere la memoria all\'infinito', () => {
    // Il tetto per-chiamata non bastava: il call-id lo sceglie chi manda.
    for (let i = 0; i < 200; i++) bufferCandidateGlobally(candidato(ALTA, `call-${i}`))

    let vive = 0
    for (let i = 0; i < 200; i++) {
      if (takeGlobalCandidates(ALTA, `call-${i}`).length > 0) vive++
    }
    expect(vive).toBeLessThanOrEqual(16)
    // E le sopravvissute sono le PIÙ RECENTI: una chiamata che sta squillando
    // davvero non dev'essere sfrattata da un'ondata precedente.
    expect(vive).toBeGreaterThan(0)
  })

  it('mittenti diversi non aggirano il tetto complessivo', () => {
    for (let i = 0; i < 100; i++) {
      bufferCandidateGlobally(candidato(`${i}`.padStart(64, '0'), CALL_ID))
    }
    let vive = 0
    for (let i = 0; i < 100; i++) {
      if (takeGlobalCandidates(`${i}`.padStart(64, '0'), CALL_ID).length > 0) vive++
    }
    expect(vive).toBeLessThanOrEqual(16)
  })

  it('la coda della sessione ha un tetto anche lei', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    // Nessuna remoteDescription ancora: tutto finisce in coda.
    for (let i = 0; i < 500; i++) {
      await s.handleSignal(forSession(s, { kind: KIND_CALL_CANDIDATE, candidate: { candidate: `c${i}` } }))
    }
    await s.accept()
    // Applicati solo quelli entro il tetto, non cinquecento.
    expect(h.pcs[0].addedCandidates.length).toBeLessThanOrEqual(128)
  })
})

describe('glare di rinegoziazione', () => {
  it('non abbatte una chiamata sana quando la collisione è solo "sto preparando un offer"', async () => {
    // BASSA è polite verso ALTA: tocca a noi cedere il passo.
    const h = harness({ selfPubkey: BASSA })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))

    // createOffer lento: apre la finestra in cui `makingOffer` è già true ma
    // setLocalDescription non è ancora arrivata, quindi lo stato è ANCORA
    // 'stable'. È lì che il rollback esplicito sarebbe illegale.
    let sbloccaOfferta: () => void = () => {}
    h.pcs[0].createOffer = () =>
      new Promise((r) => (sbloccaOfferta = () => r({ type: 'offer', sdp: SDP_OFFER })))
    h.pcs[0].onnegotiationneeded?.()
    await vi.waitFor(() => expect(h.pcs[0].signalingState).toBe('stable'))

    // Arriva il loro 25055 proprio in quella finestra.
    await s.handleSignal(forSession(s, { kind: KIND_CALL_RENEGOTIATE, sdp: SDP_OFFER }))

    // Prima: rollback in 'stable' → InvalidStateError → fail() → chiamata sana
    // abbattuta. Ora si cede il passo e si risponde, come previsto.
    expect(h.errors).toHaveLength(0)
    expect(h.ended).toHaveLength(0)
    expect(h.sent.filter((e) => e.kind === KIND_CALL_ANSWER)).toHaveLength(1)
    sbloccaOfferta()
  })
})

describe('accept, niente media orfani', () => {
  /** getUserMedia che si blocca finché il test non lo sblocca: è la finestra in
   *  cui il permesso è sullo schermo e tutto il resto può succedere. */
  function mediaSospeso(h: ReturnType<typeof harness>) {
    const streams: MediaStream[] = []
    let sblocca: () => void = () => {}
    const attesa = new Promise<void>((r) => (sblocca = r))
    h.deps.getUserMedia = async () => {
      await attesa
      const s = fakeStream(false)
      streams.push(s)
      return s
    }
    return { streams, sblocca }
  }

  it('due tocchi su "Rispondi" non aprono due PeerConnection', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    const m = mediaSospeso(h)

    // Doppio tap: lo stato resta 'incoming' per tutta l'attesa del permesso.
    const primo = s.accept()
    const secondo = s.accept()
    m.sblocca()
    await Promise.all([primo, secondo])

    expect(h.pcs).toHaveLength(1)
    expect(m.streams).toHaveLength(1)
  })

  it('se l\'altro riaggancia mentre il permesso è sullo schermo, il microfono si spegne', async () => {
    const h = harness()
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    const m = mediaSospeso(h)

    const accettazione = s.accept()
    // 25053 in arrivo: end() chiude tutto, ma le tracce non esistono ancora.
    await s.handleSignal(forSession(s, { kind: KIND_CALL_HANGUP }))
    m.sblocca()
    await accettazione

    expect(m.streams).toHaveLength(1)
    for (const t of m.streams[0].getTracks()) expect(t.stop).toHaveBeenCalled()
    // Nessun errore mostrato: è successo quello che doveva.
    expect(h.errors).toHaveLength(0)
    expect(h.ended).toHaveLength(1)
    expect(h.ended[0].reason).toBe('hangup-remote')
  })
})

describe('fine della raccolta ICE', () => {
  it('pubblica il candidate vuoto: senza, il peer resta in "checking" per sempre', async () => {
    const h = harness()
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.sent.length = 0

    // `candidate: null` è l'evento che dice "ho finito di raccogliere". Per spec
    // l'ICE agent remoto non dichiara 'failed' finché non lo riceve, e tutto il
    // recupero col relay è appeso a quello stato.
    h.pcs[0].onicecandidate?.({ candidate: null })

    await vi.waitFor(() => expect(h.sent).toHaveLength(1))
    expect(h.sent[0].kind).toBe(KIND_CALL_CANDIDATE)
    expect(JSON.parse(h.sent[0].content).candidate).toBe('')
  })
})

describe('watchdog della connessione', () => {
  it('da "connecting" tenta il relay e poi si arrende, anche se ICE non dice mai "failed"', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: true })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    expect(s.getState()).toBe('connecting')

    // Chi risponde parte senza TURN: il recupero deve rimetterlo in configurazione.
    expect(h.pcs[0].reconfigured).toBe(0)
    vi.advanceTimersByTime(CONNECT_RECOVERY_MS + 10)
    await vi.waitFor(() => expect(h.pcs[0].reconfigured).toBe(1))

    // Nemmeno col relay si aggancia: la chiamata non resta appesa.
    vi.advanceTimersByTime(CONNECT_GIVEUP_MS + 10)
    expect(h.ended[0].reason).toBe('failed')
  })

  it('non scatta se la connessione si stabilisce', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: true })
    const s = CallSession.fromIncomingOffer(h.deps, h.events, incomingOffer())
    await s.accept()
    h.pcs[0].setIceState('connected')

    vi.advanceTimersByTime(CONNECT_RECOVERY_MS + CONNECT_GIVEUP_MS + 100)
    expect(s.getState()).toBe('connected')
    expect(h.ended).toHaveLength(0)
  })
})

// ── Passaggio voce ⇄ video a chiamata in corso ───────────────────────────────
//
// Il modello è UNILATERALE, e non per comodità: `call-type` sta solo sul 25050
// e la spec NIP-AC non ha nessun messaggio per chiedere «passiamo al video».
// Chi accende accende solo la propria fotocamera; il cambio viaggia dentro
// l'SDP di un 25055, a cui si risponde con un 25051. Nessun kind nuovo, nessun
// tag nuovo: un client che di questa funzione non sa niente vede una
// rinegoziazione ordinaria.
describe('switch voce ⇄ video', () => {
  /** Porta una chiamata in uscita fino a 'connected', come nella realtà. */
  async function connessa(h: Harness, tipo: 'voice' | 'video' = 'voice') {
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, tipo)
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].setIceState('connected')
    return s
  }

  /** Lascia girare i microtask: onnegotiationneeded è asincrono, come nel browser. */
  const respira = () => new Promise((r) => setTimeout(r, 0))

  it('accende la fotocamera con un 25055, senza kind nuovi né call-type', async () => {
    const h = harness()
    const s = await connessa(h)
    const primaDei25055 = h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE).length

    await s.setLocalVideo(true)
    await respira()

    expect(h.mediaCalls[1]).toEqual({ video: true })
    const rinegoziazioni = h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE)
    expect(rinegoziazioni.length).toBe(primaDei25055 + 1)
    // Il tipo vive nell'SDP: sul 25055 non deve comparire nessun call-type.
    const ultima = rinegoziazioni[rinegoziazioni.length - 1]
    expect(ultima.tags.find((t: string[]) => t[0] === 'call-type')).toBeUndefined()
    // E nessun kind fuori da quelli della spec.
    for (const e of h.sent) {
      expect([
        KIND_CALL_OFFER, KIND_CALL_ANSWER, KIND_CALL_CANDIDATE,
        KIND_CALL_HANGUP, KIND_CALL_REJECT, KIND_CALL_RENEGOTIATE,
      ]).toContain(e.kind)
    }
  })

  it('non chiede di nuovo il microfono: aggiungerebbe una seconda traccia audio', async () => {
    const h = harness()
    const s = await connessa(h)
    await s.setLocalVideo(true)
    expect(h.mediaCalls[1]).toEqual({ video: true })
    expect(h.mediaCalls[1]).not.toHaveProperty('audio')
  })

  it('spegnere la fotocamera la CHIUDE davvero e passa a recvonly', async () => {
    const h = harness()
    const s = await connessa(h, 'video')
    const pc = h.pcs[0]
    const traccia = pc.getTransceivers().find((t) => t.kind === 'video')!.sender.track!

    await s.setLocalVideo(false)
    await respira()

    // 1. la fotocamera è chiusa: è questo, non `enabled = false`, che spegne la spia
    expect(traccia.stop).toHaveBeenCalled()
    // 2. non si invia più
    const tr = pc.getTransceivers().find((t) => t.kind === 'video')!
    expect(tr.sender.replaceCalls).toContain(null)
    // 3. la m-line resta, in recvonly: senza questo il peer resterebbe con
    //    l'ultimo fotogramma congelato invece di vedere il video sparire
    expect(tr.direction).toBe('recvonly')
    expect(h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE).length).toBeGreaterThan(0)
  })

  it('riaccendere riusa il transceiver invece di crearne un secondo', async () => {
    const h = harness()
    const s = await connessa(h, 'video')
    const pc = h.pcs[0]
    const quanti = pc.getTransceivers().length

    await s.setLocalVideo(false)
    await respira()
    await s.setLocalVideo(true)
    await respira()

    // Un secondo addTrack aggiungerebbe una m-line a ogni ciclo di accensione.
    expect(pc.getTransceivers()).toHaveLength(quanti)
    expect(pc.getTransceivers().find((t) => t.kind === 'video')!.direction).toBe('sendrecv')
  })

  it('il permesso negato NON abbatte la chiamata: si prosegue a voce', async () => {
    const h = harness()
    const s = await connessa(h)
    h.deps.getUserMedia = async () => {
      throw new DOMException('Permission denied', 'NotAllowedError')
    }

    await s.setLocalVideo(true)

    expect(s.getState()).toBe('connected')
    expect(h.ended).toHaveLength(0)
    expect(h.errors[h.errors.length - 1]).toContain('permesso negato')
    // E soprattutto: non deve consigliare di ricaricare la pagina, che a
    // chiamata in corso vorrebbe dire buttarla giù.
    expect(h.errors[h.errors.length - 1]).not.toContain('ricarica')
  })

  it('non fa nulla prima che la chiamata sia connessa', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(s.getState()).toBe('offering')

    await s.setLocalVideo(true)

    expect(h.mediaCalls).toHaveLength(1)
    expect(h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE)).toHaveLength(0)
  })

  it('legge il video del peer dal transceiver, non dagli eventi della traccia', async () => {
    const h = harness()
    const video: boolean[] = []
    h.events.onVideoStateChange = (v) => video.push(v.remote)

    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].remoteSendsVideo = true
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))

    expect(video[video.length - 1]).toBe(true)

    // Il peer spegne: la sua metà della m-line smette di inviare.
    h.pcs[0].remoteSendsVideo = false
    h.pcs[0].signalingState = 'stable'
    await s.handleSignal(forSession(s, { kind: KIND_CALL_RENEGOTIATE, sdp: SDP_OFFER }))
    expect(video[video.length - 1]).toBe(false)
  })

  it('lo storico dice videochiamata anche se il video c\'è stato solo un istante', async () => {
    const h = harness()
    const s = await connessa(h)
    await s.setLocalVideo(true)
    await respira()
    await s.setLocalVideo(false)
    await respira()
    s.end('hangup-local')

    // Cominciata a voce, finita a voce, ma del video c'è stato: la riga in chat
    // deve descrivere cosa è successo, non il titolo iniziale.
    expect(h.ended[0].videoEverActive).toBe(true)
  })

  it('una chiamata vocale senza video non sporca lo storico', async () => {
    const h = harness()
    const s = await connessa(h)
    s.end('hangup-local')
    expect(h.ended[0].videoEverActive).toBe(false)
  })

  it('due tocchi rapidi non aprono due getUserMedia', async () => {
    const h = harness()
    const s = await connessa(h)
    let sblocca: (v: MediaStream) => void = () => {}
    h.deps.getUserMedia = () => new Promise<MediaStream>((r) => (sblocca = r))

    const primo = s.setLocalVideo(true)
    const secondo = s.setLocalVideo(true)
    sblocca(fakeStream(true))
    await Promise.all([primo, secondo])

    // Il secondo tocco è caduto sul guard: una sola apertura di fotocamera.
    expect(h.mediaCalls).toHaveLength(1)
  })
})

// F-46, chiudere la scheda non lasciava tempo di salutare.
//
// `end()` spegne le nostre tracce ma non manda niente: il peer restava fino a
// ICE_DISCONNECT_GRACE_MS col microfono aperto verso una pagina che non c'era
// piu', senza alcun segno che la chiamata fosse finita. Cifrare e pubblicare il
// 25053 in quel momento non e' possibile, sono due await, e la pagina muore
// prima del primo, quindi il saluto si prepara mentre la chiamata e' viva.
describe('saluto pre-armato (F-46)', () => {
  it('prima della connessione non c\'e\' niente di pronto', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    // Ha senso: senza media in corso, il chiamante ha gia' il proprio timeout di
    // squillo e il chiamato non ha nulla da chiudere.
    expect(s.takeArmedHangup()).toBeNull()
  })

  it('a chiamata connessa il 25053 e\' gia\' cifrato e pronto', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].setIceState('connected')

    await vi.waitFor(() =>
      expect(h.sent.filter((t) => t.kind === KIND_CALL_HANGUP)).toHaveLength(1),
    )
    const armato = h.sent.find((t) => t.kind === KIND_CALL_HANGUP)!
    expect(armato.tags).toContainEqual(['p', ALTA])
    expect(s.takeArmedHangup()).not.toBeNull()
  })

  it('si consegna una volta sola', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(s.takeArmedHangup()).not.toBeNull())
    // Chi lo prende si impegna a spedirlo: una seconda chiusura non deve
    // rimandarlo.
    expect(s.takeArmedHangup()).toBeNull()
  })

  it('dopo una chiusura normale non resta armato', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].setIceState('connected')
    await vi.waitFor(() => expect(h.sent.filter((t) => t.kind === KIND_CALL_HANGUP)).toHaveLength(1))

    await s.hangup()
    // Il peer e' gia' stato avvisato dal hangup vero: un secondo 25053 sarebbe
    // solo traffico.
    expect(s.takeArmedHangup()).toBeNull()
  })
})

// Error-message assertions below intentionally exercise the Italian catalogue.
beforeEach(() => useLocaleStore.setState({ locale: 'it' }))

// Il 2026-09-13 una chiamata è morta dopo 45 secondi di "Connessione…" perché lo
// STUN non rispondeva: il chiamante non ha raccolto un solo srflx e ha offerto
// al peer due indirizzi di LAN. Il TURN dell'altro non poteva salvarla — senza
// il nostro IP pubblico non esiste permission che accetti i nostri pacchetti.
//
// La causa era la lista: due STUN insieme, di cui uno sulla porta 53, che sulle
// reti con DNS intercettato fa sparire anche le risposte dell'altro. Da qui la
// scala: un server alla volta, e si sale solo se il precedente non ha prodotto
// un indirizzo pubblico.
describe('scala STUN', () => {
  const HOST = { candidate: 'candidate:1 1 udp 2122260223 192.168.1.190 34823 typ host', type: 'host' } as const
  const SRFLX = { candidate: 'candidate:2 1 udp 1686052607 203.0.113.43 18445 typ srflx', type: 'srflx' } as const

  const stunUrls = (pc: FakePeerConnection) =>
    (pc.config.iceServers ?? [])
      .flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]))
      .filter((u) => /^stuns?:/.test(u))

  /** Solo candidate host, e poi la fine della raccolta. */
  function soloHost(pc: FakePeerConnection) {
    pc.onicecandidate?.({ candidate: HOST })
    pc.onicecandidate?.({ candidate: null })
  }

  it('il gradino successivo entra DA SOLO: è la convivenza a fare danno', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[0]])
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.sent.length = 0

    soloHost(h.pcs[0])
    await vi.waitFor(() => expect(h.pcs[0].reconfigured).toBe(1))

    expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[1]])
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
    expect(s.getState()).not.toBe('ended')
  })

  // Lo STUN muto si scopre in tre secondi, ma il peer può squillare per un
  // minuto: quasi sempre il gradino cambia mentre la offer è ancora in volo, e
  // lì un ICE restart non si può fare. La configurazione si applica subito, il
  // restart aspetta la risposta.
  it('se la offer è ancora in volo il restart aspetta, la configurazione no', async () => {
    const h = harness()
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.sent.length = 0

    soloHost(h.pcs[0])
    await vi.waitFor(() => expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[1]]))
    expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(false)

    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    await vi.waitFor(() => expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true))
  })

  // Il caso vero: lo STUN non risponde e non lo dice. La raccolta non finisce
  // mai (39,5s di ritrasmissioni), quindi la salita deve partire a tempo.
  it('si sale anche quando la raccolta non finisce mai', async () => {
    vi.useFakeTimers()
    const h = harness()
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].onicecandidate?.({ candidate: HOST })

    expect(h.pcs[0].reconfigured).toBe(0)
    await vi.advanceTimersByTimeAsync(STUN_ESCALATION_MS + 10)
    expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[1]])
  })

  it('un srflx spegne la scala: il gradino ha funzionato', async () => {
    vi.useFakeTimers()
    const h = harness()
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    h.pcs[0].onicecandidate?.({ candidate: SRFLX })

    await vi.advanceTimersByTimeAsync(STUN_ESCALATION_MS * 3)
    expect(h.pcs[0].reconfigured).toBe(0)
    expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[0]])
  })

  it('i TURN restano in configurazione mentre si sale', async () => {
    const h = harness({ hasRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    const turn = (pc: FakePeerConnection) =>
      (pc.config.iceServers ?? [])
        .flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]))
        .filter((u) => /^turns?:/.test(u))
    expect(turn(h.pcs[0])).toHaveLength(1)

    soloHost(h.pcs[0])
    await vi.waitFor(() => expect(h.pcs[0].reconfigured).toBe(1))
    expect(turn(h.pcs[0])).toHaveLength(1)
    expect(stunUrls(h.pcs[0])).toEqual([STUN_LADDER[1]])
  })

  // Con la policy 'relay' di STUN non se ne usa: i candidate arrivano dal TURN,
  // e far ripartire l'ICE non servirebbe a niente.
  it('con "sempre relay" la scala non si arma nemmeno', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: true, forceRelay: true })
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')

    await vi.advanceTimersByTimeAsync(STUN_ESCALATION_MS * 3)
    expect(h.pcs[0].reconfigured).toBe(0)
  })

  it('finita la scala non si risale: si smette di riavviare l\'ICE', async () => {
    vi.useFakeTimers()
    const h = harness()
    await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')

    for (let i = 0; i < STUN_LADDER.length + 2; i++) {
      soloHost(h.pcs[0])
      await vi.advanceTimersByTimeAsync(STUN_ESCALATION_MS + 10)
    }
    expect(h.pcs[0].reconfigured).toBe(STUN_LADDER.length - 1)
  })
})

// Esaurita la scala senza un indirizzo pubblico, l'utente deve leggere perché —
// "Connessione non stabilita" lo lasciava a indovinare — e non deve aspettare i
// 25 secondi pieni davanti a uno schermo fermo.
describe('diagnosi: nessun indirizzo pubblico', () => {
  const HOST = { candidate: 'candidate:1 1 udp 2122260223 192.168.1.190 34823 typ host', type: 'host' } as const
  const SRFLX = { candidate: 'candidate:2 1 udp 1686052607 203.0.113.43 18445 typ srflx', type: 'srflx' } as const

  /** Una chiamata a 'connecting', col recupero speso e la scala STUN finita. */
  async function senzaPiuNulla(h: Harness, candidati: readonly (RTCIceCandidateInit & { type?: RTCIceCandidateType })[] = [HOST]) {
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    expect(s.getState()).toBe('connecting')
    h.pcs[0].setIceState('failed')
    for (let i = 0; i < STUN_LADDER.length; i++) {
      for (const c of candidati) h.pcs[0].onicecandidate?.({ candidate: c })
      h.pcs[0].onicecandidate?.({ candidate: null })
      await vi.advanceTimersByTimeAsync(STUN_ESCALATION_MS + 10)
    }
    return s
  }

  it('esaurita la scala si arrende presto e dice che è lo STUN', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: false })
    await senzaPiuNulla(h)

    await vi.advanceTimersByTimeAsync(CONNECT_NO_PATH_GIVEUP_MS + 10)
    expect(h.ended[0].reason).toBe('failed')
    expect(h.errors[h.errors.length - 1]).toBe(t('calls.error.noPublicPath'))
  })

  it('un srflx cancella la diagnosi: si aspettano i 25 secondi pieni', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: false })
    await senzaPiuNulla(h, [HOST, SRFLX])

    await vi.advanceTimersByTimeAsync(CONNECT_NO_PATH_GIVEUP_MS + 10)
    expect(h.ended).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(CONNECT_GIVEUP_MS)
    expect(h.ended[0].reason).toBe('failed')
    expect(h.errors[h.errors.length - 1]).toBe('Connessione non stabilita')
  })

  // Il TURN aggiunto dal recupero produce candidate relay: sono raggiungibili,
  // e non c'entra niente che non ci sia un srflx.
  it('i soli candidate relay non sono una diagnosi di guasto', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: true })
    await senzaPiuNulla(h, [
      { candidate: 'candidate:3 1 udp 8331775 198.51.100.151 30509 typ relay', type: 'relay' } as const,
    ])

    await vi.advanceTimersByTimeAsync(CONNECT_NO_PATH_GIVEUP_MS + 10)
    expect(h.ended).toHaveLength(0)
  })

  // Un browser che non espone `type` e un candidate che non si riesce a leggere
  // non sono una rete rotta: senza informazione non si diagnostica niente.
  it('candidate di tipo ignoto: nessuna diagnosi e nessuna scorciatoia', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: false })
    await senzaPiuNulla(h, [{ candidate: 'c-illeggibile' }])

    await vi.advanceTimersByTimeAsync(CONNECT_NO_PATH_GIVEUP_MS + 10)
    expect(h.ended).toHaveLength(0)
  })

  // Il tipo si legge anche dalla riga SDP: serve ai browser che il campo non lo
  // espongono, ed è la stessa lettura che alimenta l'indicatore di esposizione.
  it('il tipo si ricava dalla riga SDP quando il campo manca', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: false })
    await senzaPiuNulla(h, [{ candidate: HOST.candidate }])

    await vi.advanceTimersByTimeAsync(CONNECT_NO_PATH_GIVEUP_MS + 10)
    expect(h.errors[h.errors.length - 1]).toBe(t('calls.error.noPublicPath'))
  })
})

describe('regressioni videochiamate: accept e tracce remote senza stream', () => {
  it('accept di una videochiamata in arrivo aggiorna subito remoteVideo = true', async () => {
    const h = harness()
    const videoStates: Array<{ local: boolean; remote: boolean }> = []
    h.events.onVideoStateChange = (v) => videoStates.push(v)
    const baseCreate = h.deps.createPeerConnection!
    h.deps.createPeerConnection = (cfg) => {
      const pc = baseCreate(cfg) as unknown as FakePeerConnection
      pc.remoteSendsVideo = true
      return pc as unknown as RTCPeerConnection
    }

    const s = CallSession.fromIncomingOffer(h.deps, h.events, {
      kind: KIND_CALL_OFFER,
      callId: 'video-in-001',
      senderPubkey: ALTA,
      recipientPubkey: BASSA,
      createdAt: Math.floor(Date.now() / 1000),
      callType: 'video',
      sdp: SDP_OFFER,
    })
    await s.accept()

    expect(videoStates.some((v) => v.remote === true)).toBe(true)
  })
})

describe('chiamate lunghe: recovery su disconnected e rinnovo TURN proattivo', () => {
  it('su ICE disconnected avvia ICE restart dopo 3s e sopravvive al rientro', async () => {
    vi.useFakeTimers()
    const h = harness({ hasRelay: true })
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].setIceState('connected')
    h.sent.length = 0

    h.pcs[0].setIceState('disconnected')
    await vi.advanceTimersByTimeAsync(ICE_DISCONNECT_RECOVERY_MS + 10)
    expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true)
    expect(h.ended).toHaveLength(0)

    // Rientra connessa prima del timeout finale: la chiamata continua.
    h.pcs[0].setIceState('connected')
    await vi.advanceTimersByTimeAsync(ICE_DISCONNECT_GRACE_MS + 1_000)
    expect(h.ended).toHaveLength(0)
    expect(s.getState()).toBe('connected')
  })

  it('regge più cambi rete consecutivi dopo il cooldown di recovery', async () => {
    vi.useFakeTimers()
    let now = 1_000_000
    const h = harness({ hasRelay: true })
    h.deps.now = () => now
    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].setIceState('connected')
    h.sent.length = 0

    // Primo cambio rete (e il peer risponde alla rinegoziazione riportando signalingState='stable')
    h.pcs[0].setIceState('failed')
    await vi.waitFor(() => expect(h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE)).toHaveLength(1))
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].setIceState('connected')

    // Passano 20s (> ICE_RECOVERY_COOLDOWN_MS) e arriva un secondo cambio rete
    now += ICE_RECOVERY_COOLDOWN_MS + 5_000
    h.pcs[0].setIceState('failed')
    await vi.waitFor(() => expect(h.sent.filter((e) => e.kind === KIND_CALL_RENEGOTIATE)).toHaveLength(2))
    expect(h.ended).toHaveLength(0)
  })

  it('rinnova proattivamente le credenziali TURN effimere prima della scadenza', async () => {
    vi.useFakeTimers()
    let now = 2_000_000
    let turnGeneration = 0
    const forceFlags: Array<boolean | undefined> = []
    const h = harness({ hasRelay: true })
    h.deps.now = () => now
    h.deps.resolveIce = async (opts) => {
      forceFlags.push(opts?.force)
      turnGeneration++
      return {
        iceServers: [
          { urls: ['stun:esempio:3478'] },
          { urls: [`turn:esempio:3478`], username: `u${turnGeneration}`, credential: `c${turnGeneration}` },
        ],
        hasRelay: true,
        source: 'flectos',
        expiresAt: now + 60_000,
      }
    }

    const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
    await s.handleSignal(forSession(s, { kind: KIND_CALL_ANSWER, sdp: SDP_ANSWER }))
    h.pcs[0].setIceState('connected')
    h.sent.length = 0

    // Avanza fino alla finestra di rinnovo (60s)
    now += 60_000
    await vi.advanceTimersByTimeAsync(60_000)

    expect(forceFlags[forceFlags.length - 1]).toBe(true)
    expect(h.pcs[0].reconfigured).toBe(1)
    expect(h.sent.some((e) => e.kind === KIND_CALL_RENEGOTIATE)).toBe(true)
    expect(h.ended).toHaveLength(0)
  })
})
