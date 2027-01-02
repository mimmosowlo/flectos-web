import { useLocaleStore } from '../localeStore'
// Instradamento dei segnali NIP-AC e filtri d'ingresso. È il livello dove vivono
// le decisioni di privacy: cosa si risponde a chi non conosciamo, e soprattutto
// cosa NON si risponde. Vedi store/callStore.ts.
//
// La sessione qui è quella vera (lib/calls/callSession.ts): si stubbano solo i
// globali del browser. Così il test copre il collegamento fra store e sessione,
// non una sua imitazione.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'

import { FakePeerConnection, fakeStream, SDP_OFFER, SDP_ANSWER } from '../../lib/calls/__tests__/fakeWebrtc'
import { azzeraTutto as azzeraTuttiGliSquilli } from '../../lib/calls/ringBudget'

// Il parametro serve a tipizzare mock.calls: senza, TypeScript vede una tupla
// vuota e `mock.calls[0][0]` non compila.
const saveCallRecord = vi.hoisted(() => vi.fn(async (_record: Record<string, unknown>) => undefined))
const upsertMergedCallRecord = vi.hoisted(() =>
  vi.fn(async (record: Record<string, unknown>) => {
    await saveCallRecord(record)
    return { record, inserted: true, changed: true }
  }),
)

// Suoneria e notifiche: interessa QUANDO vengono chiamate, non il suono.
const suoneria = vi.hoisted(() => ({ start: vi.fn((_k: string) => {}), stop: vi.fn() }))
const notifiche = vi.hoisted(() => ({
  incoming: vi.fn((_n: string, _v: boolean) => {}),
  close: vi.fn(),
  missed: vi.fn((_n: string, _c: string) => {}),
}))

vi.mock('../../lib/calls/ringtone', () => ({
  startRing: suoneria.start,
  stopRing: suoneria.stop,
  primeRingtone: vi.fn(),
}))

vi.mock('../../lib/notifications/notificationManager', () => ({
  showIncomingCallNotification: notifiche.incoming,
  closeCallNotification: notifiche.close,
  showMissedCallNotification: notifiche.missed,
}))

vi.mock('../../lib/db/database', () => ({ saveCallRecord, upsertMergedCallRecord }))

// `conRelay` decide se il mock offre un TURN: serve a distinguere "l'utente ha
// chiesto il relay" da "il relay esiste davvero", che è la distinzione su cui
// l'indicatore di privacy in chiamata non deve sbagliare.
// `dopo` gira a ogni risoluzione, DOPO aver fissato la risposta: simula ciò che
// cambia durante l'attesa.
const ice = vi.hoisted(() => ({ conRelay: false, dopo: null as null | (() => void | Promise<void>) }))

vi.mock('../../lib/calls/iceServers', () => ({
  resolveIceServers: async () => {
    const conRelay = ice.conRelay
    await ice.dopo?.()
    return {
      iceServers: conRelay
        ? [{ urls: ['stun:esempio:3478'] }, { urls: ['turn:esempio:3478'], username: 'u', credential: 'c' }]
        : [{ urls: ['stun:esempio:3478'] }],
      hasRelay: conRelay,
      source: conRelay ? 'flectos' : 'stun-only',
      expiresAt: Date.now() + 60_000,
    }
  },
  withoutRelay: (c: { iceServers: unknown[] }) => ({ ...c, iceServers: c.iceServers.slice(0, 1), hasRelay: false }),
  // La scala STUN qui non si esercita — ha i suoi test in callSession.test.ts —
  // ma deve esistere: la sessione ci passa a ogni apertura di PeerConnection.
  STUN_LADDER: ['stun:esempio:3478', 'stun:esempio:53'],
  withStunRung: (c: unknown) => c,
}))

// I wrap non si cifrano davvero: il round trip crittografico è coperto da
// ephemeralWrap.test.ts. Qui il wrap è una busta che trasporta l'evento interno.
interface FakeWrap {
  id: string
  kind: number
  __inner?: Event
}

vi.mock('../../lib/calls/ephemeralWrap', () => ({
  EPHEMERAL_WRAP_KIND: 21059,
  WRAP_BACKDATE_TOLERANCE_SEC: 172800,
  unwrapEphemeral: async (wrap: FakeWrap) => {
    if (!wrap.__inner) throw new Error('wrap non decifrabile')
    return wrap.__inner
  },
  createEphemeralWrap: async (template: EventTemplate) =>
    ({ id: 'wrap', kind: 21059, __template: template }) as unknown as Event,
}))

import { useCallStore } from '../callStore'
import { useSettingsStore } from '../settingsStore'
import { useBlockStore } from '../blockStore'
import { useContactsStore } from '../contactsStore'
import {
  buildOffer,
  buildAnswer,
  buildCandidate,
  buildHangup,
  KIND_CALL_REJECT,
  KIND_CALL_HANGUP,
  KIND_CALL_OFFER,
} from '../../lib/calls/nipAC'
import { takeGlobalCandidates, resetGlobalCandidateBuffer, RING_TIMEOUT_MS } from '../../lib/calls/callSession'

// BASSA < ALTA: chi ha la pubkey più bassa cede il glare.
const PEER_SK = generateSecretKey()
const PEER = getPublicKey(PEER_SK)
const SELF_BASSA = '0'.repeat(64)
const SELF_ALTA = 'f'.repeat(64)

const CALL_ID = '550e8400-e29b-41d4-a716-446655440000'
const ALTRO_CALL_ID = '660e8400-e29b-41d4-a716-446655440000'

let pcs: FakePeerConnection[] = []
let published: { wrap: FakeWrap & { __template?: EventTemplate }; to: string }[] = []
let versoPropriDevice: (FakeWrap & { __template?: EventTemplate })[] = []

function wrapWith(template: EventTemplate): FakeWrap {
  return { id: Math.random().toString(36), kind: 21059, __inner: finalizeEvent(template, PEER_SK) }
}

/** Wrap il cui evento interno risulta firmato da `pubkey`. La firma vera la
 *  verifica ephemeralWrap, che qui è mockato: serve solo il mittente. */
function wrapFrom(pubkey: string, template: EventTemplate): FakeWrap {
  return {
    id: Math.random().toString(36),
    kind: 21059,
    __inner: { ...finalizeEvent(template, PEER_SK), pubkey } as Event,
  }
}

const offerFrom = (self: string, callId = CALL_ID) =>
  wrapWith(buildOffer({ callId, recipientPubkey: self, sdp: SDP_OFFER, callType: 'voice' }))

function configure(self: string) {
  useCallStore.getState().configure({
    selfPubkey: self,
    loginMethod: 'generated',
    publishSignal: async (wrap, to) => {
      published.push({ wrap: wrap as unknown as FakeWrap & { __template?: EventTemplate }, to })
    },
    publishToOwnDevices: async (wrap) => {
      versoPropriDevice.push(wrap as unknown as FakeWrap & { __template?: EventTemplate })
    },
  })
}

const kindsPublished = () => published.map((p) => p.wrap.__template?.kind)

/** settingsStore e blockStore sono persistiti: senza questo, ogni setState del
 *  test finisce in una unhandled rejection dentro il middleware zustand. */
function stubLocalStorage(): void {
  const memoria = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memoria.get(k) ?? null,
    setItem: (k: string, v: string) => void memoria.set(k, v),
    removeItem: (k: string) => void memoria.delete(k),
    clear: () => memoria.clear(),
    key: () => null,
    length: 0,
  })
}

beforeEach(() => {
  stubLocalStorage()
  pcs = []
  vi.stubGlobal(
    'RTCPeerConnection',
    class extends FakePeerConnection {
      constructor(config: RTCConfiguration) {
        super(config)
        pcs.push(this)
      }
    } as unknown as typeof RTCPeerConnection,
  )
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => fakeStream(false) } })
  published = []
  versoPropriDevice = []
  saveCallRecord.mockClear()
  suoneria.start.mockClear()
  suoneria.stop.mockClear()
  notifiche.incoming.mockClear()
  notifiche.close.mockClear()
  notifiche.missed.mockClear()
  resetGlobalCandidateBuffer()
  // Il budget di squilli (F-20) e' stato di modulo e sopravvive fra un test e
  // l'altro: senza questo, dopo cinque chiamate entranti dalla stessa pubkey
  // tutte le successive verrebbero zittite e i test fallirebbero per un motivo
  // che non c'entra con cio' che stanno verificando.
  azzeraTuttiGliSquilli()
  useCallStore.getState().teardown()
  // I test esistenti usano un peer che non e' in rubrica: senza 'everyone'
  // verrebbero filtrati dal nuovo default, e fallirebbero per il motivo
  // sbagliato. Il filtro ha i suoi test dedicati piu' sotto.
  useSettingsStore.setState({
    callsEnabled: true,
    callsForceRelay: false,
    callsAllowFrom: 'everyone',
    callsRelayStrangers: false,
  })
  useBlockStore.setState({ blocked: {} })
  useContactsStore.setState({ contacts: {} })
  ice.conRelay = false
  ice.dopo = null
})

afterEach(() => {
  useCallStore.getState().teardown()
  vi.unstubAllGlobals()
})

describe('filtri in ingresso', () => {
  it('con le chiamate spente ignora l\'offer e NON manda un reject', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsEnabled: false })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().session).toBeNull()
    // Un 25054 direbbe al chiamante che siamo online: è proprio quello che
    // spegnere le chiamate deve negare.
    expect(published).toHaveLength(0)
  })

  it('da un contatto bloccato: nessuna sessione e nessuna risposta', async () => {
    configure(SELF_BASSA)
    useBlockStore.setState({ blocked: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().session).toBeNull()
    expect(published).toHaveLength(0)
  })

  it('un wrap che non riusciamo ad aprire non solleva errori in UI', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap({ id: 'x', kind: 21059 } as unknown as Event)
    expect(useCallStore.getState().error).toBeNull()
    expect(useCallStore.getState().session).toBeNull()
  })

  it('un evento indirizzato a un\'altra pubkey viene scartato', async () => {
    configure(SELF_BASSA)
    // L'offer è costruita per SELF_ALTA: parseSignal deve rifiutarla.
    await useCallStore.getState().handleWrap(offerFrom(SELF_ALTA) as unknown as Event)
    expect(useCallStore.getState().session).toBeNull()
  })
})

describe('chiamata entrante', () => {
  it('apre una sessione in stato "incoming" senza toccare media né rete', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    const s = useCallStore.getState()
    expect(s.status).toBe('incoming')
    expect(s.direction).toBe('in')
    expect(s.peerPubkey).toBe(PEER)
    expect(s.callType).toBe('voice')
    expect(published).toHaveLength(0)
  })

  it('rifiutare pubblica un 25054 e registra l\'esito "declined"', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().reject()

    expect(kindsPublished()).toEqual([KIND_CALL_REJECT])
    expect(saveCallRecord).toHaveBeenCalledTimes(1)
    expect(saveCallRecord.mock.calls[0][0]).toMatchObject({
      outcome: 'declined',
      direction: 'in',
      conversationId: PEER,
      callId: CALL_ID,
    })
    expect(useCallStore.getState().session).toBeNull()
  })

  it('un hangup del chiamante durante lo squillo registra una persa', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore
      .getState()
      .handleWrap(wrapWith(buildHangup({ callId: CALL_ID, recipientPubkey: SELF_BASSA })) as unknown as Event)

    expect(saveCallRecord.mock.calls[0][0]).toMatchObject({ outcome: 'missed', direction: 'in' })
    expect(useCallStore.getState().endedNotice?.peerPubkey).toBe(PEER)
  })
})

describe('chi può chiamarti', () => {
  it('di default (solo rubrica) uno sconosciuto viene ignorato in silenzio', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'contacts' })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().session).toBeNull()
    // Nessun reject: direbbe a uno sconosciuto che siamo online, che è
    // esattamente ciò che il filtro esiste per negare.
    expect(published).toHaveLength(0)
    expect(suoneria.start).not.toHaveBeenCalled()
  })

  it('un contatto in rubrica passa il filtro', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'contacts' })
    useContactsStore.setState({ contacts: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().status).toBe('incoming')
  })

  it('con "chiunque" passa anche chi non è in rubrica', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'everyone' })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    expect(useCallStore.getState().status).toBe('incoming')
  })
})

describe('relay automatico verso chi non è in rubrica', () => {
  it('chiamando uno sconosciuto il relay si attiva da solo', async () => {
    configure(SELF_BASSA)
    ice.conRelay = true
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().relayActive).toBe(true)
  })

  it('con un contatto salvato resta la connessione diretta', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    useContactsStore.setState({ contacts: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().relayActive).toBe(false)
  })

  it('"sempre relay" vince comunque, anche coi contatti salvati', async () => {
    configure(SELF_BASSA)
    ice.conRelay = true
    useSettingsStore.setState({ callsRelayStrangers: false, callsForceRelay: true })
    useContactsStore.setState({ contacts: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().relayActive).toBe(true)
  })

  it('spegnendo l\'opzione, verso uno sconosciuto resta diretta', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: false, callsForceRelay: false })
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().relayActive).toBe(false)
  })

  it('SEC-03: SENZA relay disponibile la chiamata a uno sconosciuto si ferma prima della PeerConnection', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    await useCallStore.getState().startCall(PEER, 'voice')

    const s = useCallStore.getState()
    expect(s.session).toBeNull()
    expect(pcs).toHaveLength(0)
    expect(published).toHaveLength(0)
    expect(s.relayBlocked).toEqual({ direction: 'out', peerPubkey: PEER, callType: 'voice' })

    // Conferma esplicita dell'utente: procede in diretta senza promettere relay.
    await useCallStore.getState().proceedWithoutRelay()
    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().status).toBe('offering')
    expect(kindsPublished()).toContain(KIND_CALL_OFFER)
    expect(useCallStore.getState().relayActive).toBe(false)
  })

  it('SEC-03: verso un contatto salvato, callsRelayStrangers senza relay non blocca', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    useContactsStore.setState({ contacts: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().status).toBe('offering')
  })

})

// Decisione D1 (2026-12-05): chi ha acceso "sempre relay" ha chiesto di non
// mostrare MAI il proprio indirizzo. Se il relay non c'è, la chiamata non parte
// in chiaro da sola: si ferma PRIMA di qualunque connessione o segnale, e
// l'utente sceglie. Prima partiva in diretta con un avviso facile da perdere.
describe('"sempre relay" senza relay disponibile: si ferma e chiede', () => {
  it('in uscita: nessuna sessione, nessun segnale, nessuna PeerConnection', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true, videoCallsEnabled: true })
    await useCallStore.getState().startCall(PEER, 'video')

    const s = useCallStore.getState()
    expect(s.session).toBeNull()
    expect(published).toHaveLength(0)
    expect(pcs).toHaveLength(0)
    expect(s.relayBlocked).toEqual({ direction: 'out', peerPubkey: PEER, callType: 'video' })
  })

  it('in uscita, "Annulla": non parte niente e il dialogo si chiude', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().startCall(PEER, 'voice')
    useCallStore.getState().dismissRelayBlocked()

    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().session).toBeNull()
    expect(published).toHaveLength(0)
  })

  it('in uscita, "Chiama lo stesso": parte in diretta e non promette il relay', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().startCall(PEER, 'voice')
    await useCallStore.getState().proceedWithoutRelay()

    const s = useCallStore.getState()
    expect(s.relayBlocked).toBeNull()
    expect(s.status).toBe('offering')
    expect(kindsPublished()).toContain(KIND_CALL_OFFER)
    expect(s.relayActive).toBe(false)
  })

  it('con il relay disponibile non chiede niente', async () => {
    configure(SELF_BASSA)
    ice.conRelay = true
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().relayActive).toBe(true)
  })

  it('SEC-03: in uscita verso sconosciuto con "relay verso sconosciuti" si ferma (fail-closed)', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().relayBlocked).toEqual({ direction: 'out', peerPubkey: PEER, callType: 'voice' })
    expect(useCallStore.getState().session).toBeNull()
    expect(pcs).toHaveLength(0)
    expect(published).toHaveLength(0)
  })

  it('SEC-03: in entrata da sconosciuto con "relay verso sconosciuti" si ferma prima della PeerConnection', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()

    expect(useCallStore.getState().relayBlocked).toEqual({ direction: 'in' })
    expect(useCallStore.getState().status).toBe('incoming')
    expect(pcs).toHaveLength(0)
    expect(published).toHaveLength(0)

    await useCallStore.getState().proceedWithoutRelay()
    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().status).toBe('connecting')
    expect(pcs).toHaveLength(1)
  })

  it('SEC-03: in entrata da contatto salvato con "relay verso sconosciuti" non blocca', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsRelayStrangers: true, callsForceRelay: false })
    useContactsStore.setState({ contacts: { [SELF_BASSA]: [PEER] } })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()

    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().status).toBe('connecting')
    expect(pcs).toHaveLength(1)
  })

  it('in entrata: "Rispondi" non apre niente e la chiamata continua a squillare', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()

    const s = useCallStore.getState()
    expect(s.relayBlocked).toEqual({ direction: 'in' })
    expect(s.status).toBe('incoming')
    expect(pcs).toHaveLength(0)
    expect(published).toHaveLength(0)
  })

  it('in entrata, "Rispondi lo stesso": risponde', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()
    await useCallStore.getState().proceedWithoutRelay()

    const s = useCallStore.getState()
    expect(s.relayBlocked).toBeNull()
    expect(s.status).toBe('connecting')
    expect(pcs).toHaveLength(1)
  })

  it('se chi chiama riaggancia mentre il dialogo è aperto, il dialogo sparisce', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()
    await useCallStore.getState().handleWrap(
      wrapWith(buildHangup({ callId: CALL_ID, recipientPubkey: SELF_BASSA })) as unknown as Event,
    )

    expect(useCallStore.getState().relayBlocked).toBeNull()
    expect(useCallStore.getState().status).toBe('idle')
  })

  // La configurazione controllata deve essere quella usata: risolvendola due
  // volte, un relay sparito in mezzo faceva partire la chiamata in diretta.
  it('in uscita: il relay sparisce subito dopo il controllo, la chiamata resta sul relay', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    ice.conRelay = true
    ice.dopo = () => { ice.conRelay = false }
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().status).toBe('offering')
    expect(useCallStore.getState().relayActive).toBe(true)
  })

  it('in entrata: idem per chi risponde', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    ice.conRelay = true
    ice.dopo = () => { ice.conRelay = false }
    await useCallStore.getState().accept()

    expect(useCallStore.getState().status).toBe('connecting')
    expect(useCallStore.getState().relayActive).toBe(true)
  })

  it('una chiamata arrivata durante il controllo non viene coperta dal dialogo', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsForceRelay: true })
    ice.dopo = async () => {
      ice.dopo = null
      await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    }
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().status).toBe('incoming')
    expect(useCallStore.getState().relayBlocked).toBeNull()
  })
})

describe('suoneria e notifiche', () => {
  it('una chiamata in arrivo squilla e mostra la notifica di sistema', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(suoneria.start).toHaveBeenCalledWith('incoming')
    // La notifica non è un di più: con la tab in secondo piano il modale si apre
    // in una scheda che l'utente non sta guardando.
    expect(notifiche.incoming).toHaveBeenCalledTimes(1)
    expect(notifiche.incoming.mock.calls[0][1]).toBe(false) // chiamata vocale
  })

  it('una chiamata in uscita ha la sua suoneria di ritorno', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(suoneria.start).toHaveBeenCalledWith('outgoing')
    // Nessuna notifica di sistema per chi chiama: sta guardando lo schermo.
    expect(notifiche.incoming).not.toHaveBeenCalled()
  })

  it('rispondere ferma la suoneria e chiude la notifica', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()

    expect(suoneria.stop).toHaveBeenCalled()
    expect(notifiche.close).toHaveBeenCalled()
  })

  it('rifiutare ferma la suoneria', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    suoneria.stop.mockClear()
    await useCallStore.getState().reject()
    expect(suoneria.stop).toHaveBeenCalled()
  })

  it('una persa notifica; una rifiutata da noi no', async () => {
    configure(SELF_BASSA)
    // Il chiamante riaggancia mentre squilla → persa.
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore
      .getState()
      .handleWrap(wrapWith(buildHangup({ callId: CALL_ID, recipientPubkey: SELF_BASSA })) as unknown as Event)
    expect(notifiche.missed).toHaveBeenCalledTimes(1)

    notifiche.missed.mockClear()
    // Rifiutata da noi: l'abbiamo vista, non serve avvisarci.
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, ALTRO_CALL_ID) as unknown as Event)
    await useCallStore.getState().reject()
    expect(notifiche.missed).not.toHaveBeenCalled()
  })

  it('teardown zittisce tutto: nessuna notifica appesa dopo il logout', () => {
    configure(SELF_BASSA)
    useCallStore.getState().teardown()
    expect(suoneria.stop).toHaveBeenCalled()
    expect(notifiche.close).toHaveBeenCalled()
  })
})

describe('candidate senza sessione', () => {
  it('finiscono nel buffer globale invece di essere buttati', async () => {
    configure(SELF_BASSA)
    const candidate = { candidate: 'candidate:1 1 udp 1 203.0.113.1 4432 typ srflx' }
    await useCallStore
      .getState()
      .handleWrap(
        wrapWith(buildCandidate({ callId: CALL_ID, recipientPubkey: SELF_BASSA, candidate })) as unknown as Event,
      )

    expect(takeGlobalCandidates(PEER, CALL_ID)).toHaveLength(1)
    expect(useCallStore.getState().session).toBeNull()
  })
})

describe('occupato e glare', () => {
  it('già in chiamata con un altro: rifiuta la nuova con un 25054', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    const primaSessione = useCallStore.getState().session

    // Secondo offer, stesso peer ma chiamata diversa, mentre siamo già occupati.
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, ALTRO_CALL_ID) as unknown as Event)

    expect(useCallStore.getState().session).toBe(primaSessione)
    expect(kindsPublished()).toEqual([KIND_CALL_REJECT])
    expect(published[0].wrap.__template?.tags.find((t) => t[0] === 'call-id')?.[1]).toBe(ALTRO_CALL_ID)
  })

  it('glare perso (pubkey più bassa): chiude la nostra e accetta la loro come entrante', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().direction).toBe('out')
    published = []

    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, ALTRO_CALL_ID) as unknown as Event)

    const s = useCallStore.getState()
    expect(s.direction).toBe('in')
    expect(s.status).toBe('incoming')
    expect(s.session?.callId).toBe(ALTRO_CALL_ID)
    // Nessun reject: la loro chiamata l'abbiamo accettata, non respinta.
    expect(kindsPublished()).not.toContain(KIND_CALL_REJECT)
    // La nostra chiamata annullata resta comunque nello storico.
    expect(saveCallRecord.mock.calls[0][0]).toMatchObject({ direction: 'out', outcome: 'missed' })
  })

  it('glare vinto (pubkey più alta): tiene la propria e rifiuta la loro', async () => {
    configure(SELF_ALTA)
    await useCallStore.getState().startCall(PEER, 'voice')
    const nostra = useCallStore.getState().session
    published = []

    await useCallStore.getState().handleWrap(offerFrom(SELF_ALTA, ALTRO_CALL_ID) as unknown as Event)

    expect(useCallStore.getState().session).toBe(nostra)
    expect(useCallStore.getState().direction).toBe('out')
    expect(kindsPublished()).toEqual([KIND_CALL_REJECT])
  })
})

describe('chiamata in uscita', () => {
  it('pubblica un 25050 e passa in "offering"', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(kindsPublished()).toContain(KIND_CALL_OFFER)
    expect(useCallStore.getState().status).toBe('offering')
    expect(useCallStore.getState().peerPubkey).toBe(PEER)
  })

  it('permesso microfono negato: errore in chiaro e nessuna sessione appesa', async () => {
    configure(SELF_BASSA)
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => {
          throw new Error('NotAllowedError')
        },
      },
    })
    await useCallStore.getState().startCall(PEER, 'voice')

    expect(useCallStore.getState().session).toBeNull()
    expect(useCallStore.getState().error).toContain('NotAllowedError')
  })

  it('un publish fallito non lascia lo store inceppato né la suoneria accesa', async () => {
    configure(SELF_BASSA)
    // Nessun relay raggiungibile: il 25050 non parte.
    useCallStore.getState().configure({
      selfPubkey: SELF_BASSA,
      loginMethod: 'generated',
      publishSignal: async () => {
        throw new Error('nessun relay ha accettato')
      },
      publishToOwnDevices: async () => undefined,
    })

    await useCallStore.getState().startCall(PEER, 'voice')

    const s = useCallStore.getState()
    // Prima restava una sessione MORTA nello store: da lì il guard "una
    // chiamata alla volta" bloccava ogni chiamata futura fino al reload.
    expect(s.session).toBeNull()
    expect(s.status).toBe('idle')
    expect(s.error).toContain('Impossibile avviare la chiamata')
    expect(suoneria.start).not.toHaveBeenCalled()

    // E la prova che conta: si può richiamare.
    configure(SELF_BASSA)
    await useCallStore.getState().startCall(PEER, 'voice')
    expect(useCallStore.getState().session).not.toBeNull()
  })

  it('non avvia una seconda chiamata mentre una è in corso', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().startCall(PEER, 'voice')
    const prima = useCallStore.getState().session
    await useCallStore.getState().startCall('a'.repeat(64), 'voice')
    expect(useCallStore.getState().session).toBe(prima)
  })
})

// Più dispositivi sulla stessa identità squillano tutti: è il protocollo, non un
// difetto. Quello che non deve succedere è che continuino a squillare dopo che
// uno ha risposto, e che registrino una "persa" mentre si sta parlando.
// Su Chrome Android `new Notification()` lancia "Illegal constructor": la
// notifica va mostrata dal service worker. La causa è corretta in
// notificationManager, ma la chiusura di una chiamata non deve dipendere dal
// fatto che quel canale funzioni.
describe('una notifica che fallisce non ferma la chiamata', () => {
  it('la persa viene comunque chiusa e registrata nello storico', async () => {
    vi.useFakeTimers()
    configure(SELF_BASSA)
    notifiche.missed.mockImplementationOnce(() => {
      throw new TypeError('Illegal constructor')
    })

    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    vi.advanceTimersByTime(RING_TIMEOUT_MS + 10)

    const s = useCallStore.getState()
    expect(s.session).toBeNull()
    expect(s.status).toBe('idle')
    await vi.waitFor(() => expect(saveCallRecord).toHaveBeenCalled())
    expect(saveCallRecord.mock.calls[0][0].outcome).toBe('missed')
  })

  it('lo squillo entrante parte anche se la notifica non si mostra', async () => {
    configure(SELF_BASSA)
    notifiche.incoming.mockImplementationOnce(() => {
      throw new TypeError('Illegal constructor')
    })

    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().status).toBe('incoming')
    expect(suoneria.start).toHaveBeenCalledWith('incoming')
  })
})

describe('replay di una chiamata già conclusa', () => {
  it('lo stesso offer ripubblicato non fa risquillare', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().reject()
    expect(useCallStore.getState().session).toBeNull()

    suoneria.start.mockClear()
    published.length = 0
    // Stesso call-id, evento NUOVO: la deduplica dei wrap è sull'id
    // dell'evento e non lo ferma.
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    expect(useCallStore.getState().session).toBeNull()
    expect(suoneria.start).not.toHaveBeenCalled()
    // E nemmeno un secondo rifiuto: chi l'ha mandata ha già avuto risposta, e
    // un altro 25054 direbbe solo che siamo ancora qui.
    expect(published).toHaveLength(0)
  })

  it('una chiamata NUOVA dallo stesso peer squilla comunque', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().reject()

    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, ALTRO_CALL_ID) as unknown as Event)
    expect(useCallStore.getState().status).toBe('incoming')
  })
})

// F-20: prima di questo, un contatto poteva far ripartire suoneria e notifica
// all'infinito, bastava un callId nuovo ogni volta.
describe('budget di squilli per chiamante', () => {
  /** Una chiamata entrante da `da`, con callId unico, poi chiusa. */
  async function squilloEChiudi(da: string, n: number) {
    await useCallStore.getState().handleWrap(offerFrom(da, `call-budget-${n}`) as unknown as Event)
    const suonava = useCallStore.getState().status === 'incoming'
    if (suonava) await useCallStore.getState().reject()
    return suonava
  }

  it('chi insiste viene zittito, e in SILENZIO', async () => {
    configure(SELF_BASSA)
    let squillati = 0
    for (let i = 0; i < 9; i++) if (await squilloEChiudi(SELF_BASSA, i)) squillati++

    // Il budget e' 5: le prime passano, le altre no.
    expect(squillati).toBe(5)

    // E dopo il budget non deve partire NESSUNA sessione: niente squillo,
    // niente notifica. Se rispondessimo con un 25054 diremmo a chi chiama che
    // il telefono e' acceso, un oracolo di presenza travestito da difesa.
    const primaDeiRifiuti = published.length
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, 'call-budget-muto') as unknown as Event)
    expect(useCallStore.getState().session).toBeNull()
    expect(published.length).toBe(primaDeiRifiuti)
  })

  it('un altro chiamante non viene toccato', async () => {
    configure(SELF_BASSA)
    for (let i = 0; i < 9; i++) await squilloEChiudi(SELF_BASSA, i)
    expect(useCallStore.getState().session).toBeNull() // PEER e' zittito

    // Un mittente DIVERSO: il budget e' per-chiamante, e zittire uno non deve
    // zittire nessun altro, sarebbe una negazione di servizio regalata a chi
    // molesta.
    const ALTRO_PEER = '7'.repeat(64)
    await useCallStore.getState().handleWrap(
      wrapFrom(ALTRO_PEER, buildOffer({
        callId: 'call-altro', recipientPubkey: SELF_BASSA, sdp: SDP_OFFER, callType: 'voice',
      })) as unknown as Event,
    )
    expect(useCallStore.getState().status).toBe('incoming')
  })
})

describe('annullamento che arriva prima dell\'offer', () => {
  it('un hangup decifrato per primo impedisce allo squillo di partire', async () => {
    configure(SELF_BASSA)
    // La decifratura è asincrona: con un signer remoto i due wrap possono
    // completare in ordine invertito. Qui si riproduce l'esito.
    await useCallStore.getState().handleWrap(
      wrapWith(buildHangup({ callId: CALL_ID, recipientPubkey: SELF_BASSA })) as unknown as Event,
    )
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)

    // Prima: l'offer creava una sessione che nessuno cancellava più, e l'altro
    // sentiva squillare per sessanta secondi.
    expect(useCallStore.getState().session).toBeNull()
    expect(suoneria.start).not.toHaveBeenCalled()
  })
})

describe('più dispositivi sulla stessa identità', () => {
  const selfHangup = (self: string, callId = CALL_ID) =>
    wrapFrom(self, buildHangup({ callId, recipientPubkey: self }))

  it('rispondendo, avvisa i propri altri dispositivi', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()

    expect(versoPropriDevice).toHaveLength(1)
    const t = versoPropriDevice[0].__template
    expect(t?.kind).toBe(KIND_CALL_HANGUP)
    // Indirizzato a NOI stessi, con lo stesso call-id: è la chiave con cui gli
    // altri device riconoscono quale squillo spegnere.
    expect(t?.tags).toContainEqual(['p', SELF_BASSA])
    expect(t?.tags).toContainEqual(['call-id', CALL_ID])
  })

  it('anche rifiutando: chi rifiuta da un device zittisce gli altri', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().reject()
    expect(versoPropriDevice).toHaveLength(1)
  })

  it('chi lo riceve mentre squilla chiude senza persa, senza storico e senza banner', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    expect(useCallStore.getState().status).toBe('incoming')

    await useCallStore.getState().handleWrap(selfHangup(SELF_BASSA) as unknown as Event)

    const s = useCallStore.getState()
    expect(s.session).toBeNull()
    expect(s.status).toBe('idle')
    expect(suoneria.stop).toHaveBeenCalled()
    // La chiamata la registra il device che l'ha presa davvero.
    expect(saveCallRecord).not.toHaveBeenCalled()
    expect(notifiche.missed).not.toHaveBeenCalled()
    expect(s.endedNotice).toBeNull()
  })

  it('l\'eco del proprio annuncio non chiude la chiamata che si sta accettando', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()
    const sessione = useCallStore.getState().session

    // Lo stesso annuncio torna indietro dai relay: chi l'ha spedito lo ignora.
    await useCallStore.getState().handleWrap(selfHangup(SELF_BASSA) as unknown as Event)
    expect(useCallStore.getState().session).toBe(sessione)
  })

  it('non fa altro che chiudere uno squillo: una offer da noi stessi non apre nulla', async () => {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(
      wrapFrom(SELF_BASSA, buildOffer({ callId: ALTRO_CALL_ID, recipientPubkey: SELF_BASSA, sdp: SDP_OFFER, callType: 'voice' })) as unknown as Event,
    )
    expect(useCallStore.getState().session).toBeNull()
    expect(suoneria.start).not.toHaveBeenCalled()
  })
})

describe('segnali della chiamata in corso contro i filtri in ingresso', () => {
  // Regressione. "Solo contatti" e la lista dei bloccati esistono per decidere
  // se uno SCONOSCIUTO puo' farci squillare il telefono. Applicandoli anche ai
  // segnali di una chiamata gia' aperta, la risposta di chi stavamo chiamando
  // veniva buttata: chi chiamava squillava all'infinito e chi rispondeva
  // restava su "connessione". Ed e' il caso normale, perche' "solo contatti"
  // e' il default.
  it('la answer di chi NON e\' in rubrica raggiunge comunque la chiamata che abbiamo iniziato noi', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'contacts' })
    useContactsStore.setState({ contacts: {} })
    await useCallStore.getState().startCall(PEER, 'voice')
    const callId = useCallStore.getState().session!.callId

    await useCallStore.getState().handleWrap(
      wrapWith(buildAnswer({ callId, recipientPubkey: SELF_BASSA, sdp: SDP_ANSWER })) as unknown as Event,
    )

    expect(useCallStore.getState().status).toBe('connecting')
  })

  it('anche l\'hangup di chi NON e\' in rubrica chiude la chiamata che abbiamo iniziato noi', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'contacts' })
    useContactsStore.setState({ contacts: {} })
    await useCallStore.getState().startCall(PEER, 'voice')
    const callId = useCallStore.getState().session!.callId

    await useCallStore.getState().handleWrap(
      wrapWith(buildHangup({ callId, recipientPubkey: SELF_BASSA })) as unknown as Event,
    )

    expect(useCallStore.getState().session).toBeNull()
  })

  it('uno sconosciuto con un call-id che non e\' il nostro resta fuori', async () => {
    configure(SELF_BASSA)
    useSettingsStore.setState({ callsAllowFrom: 'contacts' })
    useContactsStore.setState({ contacts: {} })
    await useCallStore.getState().startCall(PEER, 'voice')
    const sessione = useCallStore.getState().session

    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA, ALTRO_CALL_ID) as unknown as Event)

    expect(useCallStore.getState().session).toBe(sessione)
  })
})

// F-46, la scheda chiusa lasciava il peer a parlare da solo.
//
// `teardown()` gira al cleanup di ChatLayout e su `pagehide`. Chiamava solo
// `end()`, che spegne le nostre tracce e chiude la PeerConnection senza dire
// niente a nessuno: all'altro capo la chiamata restava viva fino allo scadere
// del timeout ICE, col microfono aperto e nessun segno che fosse finita.
describe('chiusura improvvisa (F-46)', () => {
  async function chiamataConnessa() {
    configure(SELF_BASSA)
    await useCallStore.getState().handleWrap(offerFrom(SELF_BASSA) as unknown as Event)
    await useCallStore.getState().accept()
    pcs[0].setIceState('connected')
    await vi.waitFor(() =>
      expect(useCallStore.getState().session?.getState()).toBe('connected'),
    )
    // Il saluto si cifra in un microtask: si aspetta che sia pronto, altrimenti
    // il test misurerebbe la corsa invece del comportamento.
    await vi.waitFor(() => expect(useCallStore.getState().session).not.toBeNull())
    await Promise.resolve()
    await Promise.resolve()
  }

  it('teardown pubblica il 25053 invece di sparire in silenzio', async () => {
    await chiamataConnessa()
    published = []

    useCallStore.getState().teardown()

    const saluti = published.filter((p) => p.wrap.__template?.kind === KIND_CALL_HANGUP)
    expect(saluti).toHaveLength(1)
    expect(saluti[0].to).toBe(PEER)
    expect(saluti[0].wrap.__template?.tags).toContainEqual(['call-id', CALL_ID])
  })

  it('dopo un hangup normale non ne manda un secondo', async () => {
    await chiamataConnessa()
    await useCallStore.getState().hangup()
    published = []

    // Il peer e' gia' stato avvisato: il teardown che segue non deve ripetersi.
    useCallStore.getState().teardown()
    expect(published).toHaveLength(0)
  })

  it('senza chiamata in corso non pubblica niente', async () => {
    configure(SELF_BASSA)
    published = []
    useCallStore.getState().teardown()
    expect(published).toHaveLength(0)
  })
})

describe('deduplica inner.id (S-16)', () => {
  it('scarta lo stesso inner event ripubblicato dentro un nuovo wrap', async () => {
    configure(SELF_BASSA)
    const first = offerFrom(SELF_BASSA)
    const replayed = { ...first, id: 'wrap-diverso-2' }

    await useCallStore.getState().handleWrap(first as unknown as Event)
    expect(useCallStore.getState().session?.callId).toBe(CALL_ID)

    // Rifiuta/chiude la prima chiamata; anche senza attendere la TTL di
    // chiamateConcluse, il replay dello stesso inner.id va ignorato.
    await useCallStore.getState().reject()
    expect(useCallStore.getState().session).toBeNull()
    suoneria.start.mockClear()

    await useCallStore.getState().handleWrap(replayed as unknown as Event)
    expect(useCallStore.getState().session).toBeNull()
    expect(suoneria.start).not.toHaveBeenCalled()
  })
})

// Error-message assertions below intentionally exercise the Italian catalogue.
beforeEach(() => useLocaleStore.setState({ locale: 'it' }))
