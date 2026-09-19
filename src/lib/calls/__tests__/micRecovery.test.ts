// Recupero del microfono a chiamata in corso.
//
// Il guasto segnalato in uso reale: durante una chiamata, se lo schermo del
// telefono si spegneva, l'altra persona smetteva di sentire finché non lo si
// riaccendeva. Non è un difetto di rete né di crittografia — il downlink reggeva.
// È Chromium che, quando l'ingresso audio smette di consegnare campioni, aspetta
// 12 secondi, ferma la sorgente, porta la traccia in `ended` e spara l'evento
// (chromium:722335). Da lì in poi il sender spedisce silenzio, e senza un handler
// nessuno se ne accorge: la chiamata sembra viva.
//
// Questi test bloccano le quattro cose che rendono il recupero corretto:
//   1. la traccia nuova va sul SENDER, con `replaceTrack` (niente rinegoziazione);
//   2. si richiede SOLO l'audio (riaccendere la fotocamera da soli sarebbe grave);
//   3. lo stato di muto si rispetta (chi si era zittito non deve tornare a trasmettere);
//   4. con la pagina nascosta non si tenta: si aspetta il ritorno in primo piano.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Event } from 'nostr-tools'
import { CallSession, type CallSessionDeps, type CallSessionEvents } from '../callSession'
import type { IceConfig } from '../iceServers'
import { FakePeerConnection } from './fakeWebrtc'
import { t } from '../../../i18n'

const BASSA = '1'.repeat(64)
const ALTA = 'f'.repeat(64)

type Traccia = MediaStreamTrack & {
  readyState: MediaStreamTrackState
  muted: boolean
  onended: (() => void) | null
  onmute: (() => void) | null
  onunmute: (() => void) | null
  stop: ReturnType<typeof vi.fn>
}

function traccia(kind: 'audio' | 'video'): Traccia {
  return {
    kind,
    enabled: true,
    readyState: 'live',
    muted: false,
    onended: null,
    onmute: null,
    onunmute: null,
    stop: vi.fn(),
  } as unknown as Traccia
}

function streamFinto(...tracks: Traccia[]): MediaStream {
  return {
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    addTrack: (t: MediaStreamTrack) => { if (!tracks.includes(t as Traccia)) tracks.push(t as Traccia) },
    removeTrack: (t: MediaStreamTrack) => {
      const i = tracks.indexOf(t as Traccia)
      if (i >= 0) tracks.splice(i, 1)
    },
  } as unknown as MediaStream
}

/** Il finto `document`: solo ciò che serve a `visibilitychange`. */
function documentFinto(iniziale: DocumentVisibilityState = 'visible') {
  const handlers = new Set<() => void>()
  const doc = {
    visibilityState: iniziale,
    addEventListener: (t: string, h: () => void) => { if (t === 'visibilitychange') handlers.add(h) },
    removeEventListener: (t: string, h: () => void) => { if (t === 'visibilitychange') handlers.delete(h) },
  }
  return {
    doc,
    listeners: () => handlers.size,
    diventa: (stato: DocumentVisibilityState) => {
      doc.visibilityState = stato
      for (const h of [...handlers]) h()
    },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

interface Harness {
  deps: CallSessionDeps
  events: CallSessionEvents
  pcs: FakePeerConnection[]
  mediaCalls: MediaStreamConstraints[]
  /** Gli stream restituiti da getUserMedia, in ordine: il primo è quello iniziale. */
  streams: MediaStream[]
  errors: string[]
  /** La prossima chiamata a getUserMedia fallisce (es. dispositivo occupato). */
  fallisci: { si: boolean }
}

function harness(primo: MediaStream): Harness {
  const pcs: FakePeerConnection[] = []
  const mediaCalls: MediaStreamConstraints[] = []
  const streams: MediaStream[] = [primo]
  const errors: string[] = []
  const fallisci = { si: false }

  const ice: IceConfig = { iceServers: [], hasRelay: false, source: 'stun-only', expiresAt: Date.now() + 60_000 }
  const deps: CallSessionDeps = {
    selfPubkey: BASSA,
    loginMethod: 'generated',
    publishSignal: async () => undefined,
    resolveIce: async () => ice,
    forceRelay: () => false,
    createPeerConnection: (config) => {
      const pc = new FakePeerConnection(config)
      pcs.push(pc)
      return pc as unknown as RTCPeerConnection
    },
    getUserMedia: async (constraints) => {
      mediaCalls.push(constraints)
      if (fallisci.si) throw new DOMException('busy', 'NotReadableError')
      return streams[mediaCalls.length - 1] ?? streams[0]
    },
    // Non passa dal crypto worker: qui interessa COSA si manda, non come si cifra.
    wrapSignal: async () => ({ id: 'x', kind: 21059 } as unknown as Event),
  }
  const events: CallSessionEvents = {
    onError: (m) => errors.push(m),
  }
  return { deps, events, pcs, mediaCalls, streams, errors, fallisci }
}

/** Chiamata in uscita, già con la sua traccia audio sorvegliata. */
async function inChiamata(audio: Traccia) {
  const h = harness(streamFinto(audio))
  const s = await CallSession.startOutgoing(h.deps, h.events, ALTA, 'voice')
  return { h, s, sender: h.pcs[0].transceivers[0] }
}

beforeEach(() => {
  vi.stubGlobal('document', documentFinto().doc)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('il browser termina la traccia microfono', () => {
  it('la rimpiazza sul sender, con una nuova getUserMedia di solo audio', async () => {
    const audio = traccia('audio')
    const { h, sender } = await inChiamata(audio)
    expect(h.mediaCalls).toEqual([{ audio: true, video: false }])

    const nuova = traccia('audio')
    h.streams.push(streamFinto(nuova))
    audio.readyState = 'ended'
    audio.onended?.()
    await flush()
    await flush()

    // Solo audio: chiedere anche il video riaccenderebbe la fotocamera da soli.
    expect(h.mediaCalls[1]).toEqual({ audio: true })
    // `replaceTrack` e non un secondo `addTrack`: il transceiver resta uno solo,
    // quindi niente rinegoziazione e nessuna m-line in più.
    expect(sender.sender.replaceCalls).toEqual([nuova])
    // La traccia vecchia esce dallo stream locale e viene fermata davvero.
    expect(audio.stop).toHaveBeenCalledTimes(1)
    expect(h.streams[0].getAudioTracks()).toEqual([nuova])
  })

  it('rispetta il muto: la traccia recuperata nasce disattivata', async () => {
    const audio = traccia('audio')
    const { h, s } = await inChiamata(audio)
    s.setMicMuted(true)

    const nuova = traccia('audio')
    h.streams.push(streamFinto(nuova))
    audio.readyState = 'ended'
    audio.onended?.()
    await flush()
    await flush()

    // Chi si era zittito non deve tornare a trasmettere perché il sistema ha
    // ripreso il microfono: sarebbe il pulsante del muto che smette di funzionare
    // proprio quando serve.
    expect(nuova.enabled).toBe(false)
  })

  it('non richiede il dispositivo se la traccia si è ripresa da sola', async () => {
    // Nascosta: `onmute` segnala ma non tenta (il browser non concederebbe il
    // dispositivo). Quando la pagina torna, la traccia può essere già tornata a
    // consegnare campioni: chiedere di nuovo il microfono sarebbe una richiesta
    // senza motivo, con l'indicatore di privacy che ricompare su Android.
    const doc = documentFinto('hidden')
    vi.stubGlobal('document', doc.doc)
    const audio = traccia('audio')
    const { h } = await inChiamata(audio)

    audio.muted = true
    audio.onmute?.()
    await flush()
    expect(h.mediaCalls).toHaveLength(1)

    audio.muted = false
    doc.diventa('visible')
    await flush()
    await flush()
    expect(h.mediaCalls).toHaveLength(1)
  })

  it('non tenta il recupero con la pagina nascosta, e lo fa al ritorno', async () => {
    const doc = documentFinto('hidden')
    vi.stubGlobal('document', doc.doc)
    const audio = traccia('audio')
    const { h } = await inChiamata(audio)

    const nuova = traccia('audio')
    h.streams.push(streamFinto(nuova))
    audio.readyState = 'ended'
    audio.onended?.()
    await flush()
    await flush()
    // Nascosta: il browser non concede il dispositivo, tentare sarebbe inutile.
    expect(h.mediaCalls).toHaveLength(1)

    doc.diventa('visible')
    await flush()
    await flush()
    expect(h.mediaCalls).toHaveLength(2)
    expect(h.mediaCalls[1]).toEqual({ audio: true })
  })

  it('a chiamata conclusa il recupero non riparte', async () => {
    const doc = documentFinto('hidden')
    vi.stubGlobal('document', doc.doc)
    const audio = traccia('audio')
    const { h, s } = await inChiamata(audio)

    audio.readyState = 'ended'
    audio.onended?.()
    await flush()
    s.end('hangup-local')
    expect(doc.listeners()).toBe(0) // la sorveglianza muore con la sessione

    doc.diventa('visible')
    await flush()
    await flush()
    expect(h.mediaCalls).toHaveLength(1)
  })

  it('se il dispositivo è occupato lo dice, senza abbattere la chiamata', async () => {
    const audio = traccia('audio')
    const { h } = await inChiamata(audio)
    h.fallisci.si = true

    audio.readyState = 'ended'
    audio.onended?.()
    await flush()
    await flush()

    // Il messaggio esiste, dice cosa è successo, e la sessione è ancora viva.
    // Confrontato con le CHIAVI del dizionario e non con una sottostringa
    // italiana: l'oggetto del test è la mappatura, non la lingua.
    expect(h.errors).toEqual([
      t('calls.error.micLost', { reason: t('calls.media.busy', { device: t('calls.media.theMic') }) }),
    ])
  })
})
