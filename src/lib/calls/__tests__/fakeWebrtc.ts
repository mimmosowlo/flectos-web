// Finti WebRTC e MediaStream condivisi fra i test delle chiamate. Non è un file
// di test (niente suffisso .test.ts): vitest non lo raccoglie.
//
// Sta qui e non dentro un singolo test perché lo usano sia callSession.test.ts
// (che inietta la factory) sia callStore.test.ts (che invece stubba i globali del
// browser): due copie divergerebbero e i due livelli smetterebbero di testare la
// stessa cosa.
import { vi } from 'vitest'

export const SDP_OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=offer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=rtpmap:111 opus/48000/2\r\n'
export const SDP_ANSWER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=answer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=rtpmap:111 opus/48000/2\r\n'

/** Il sender restituito da addTrack. Registra le sostituzioni: `replaceTrack(null)`
 *  è metà dello spegnimento della fotocamera, e va potuto verificare. */
export class FakeSender {
  replaceCalls: (MediaStreamTrack | null)[] = []
  constructor(public track: MediaStreamTrack | null) {}
  async replaceTrack(t: MediaStreamTrack | null): Promise<void> {
    this.track = t
    this.replaceCalls.push(t)
  }
}

/**
 * Transceiver finto.
 *
 * Due comportamenti sono copiati dal browser vero perché senza di loro il finto
 * sarebbe indulgente proprio dove serve severità:
 *   - cambiare `direction` marca la sessione da rinegoziare e fa scattare
 *     `onnegotiationneeded` (in un microtask, come nel browser: sincrono
 *     nasconderebbe gli ordinamenti sbagliati);
 *   - `currentDirection` NON segue `direction` all'istante: si aggiorna solo
 *     quando una descrizione viene applicata. È la ragione per cui il codice
 *     legge il video remoto dopo setLocalDescription e non prima.
 */
export class FakeTransceiver {
  currentDirection: RTCRtpTransceiverDirection | null = null
  receiver: { track: MediaStreamTrack | null }
  private _direction: RTCRtpTransceiverDirection = 'sendrecv'

  constructor(
    public readonly sender: FakeSender,
    public readonly kind: 'audio' | 'video',
    private readonly pc: FakePeerConnection,
    direzione: RTCRtpTransceiverDirection = 'sendrecv',
  ) {
    this.receiver = { track: fakeTrack(kind) }
    // Diretto sul campo privato: la direzione INIZIALE non è un cambio, e non
    // deve far scattare una rinegoziazione.
    this._direction = direzione
  }

  get direction(): RTCRtpTransceiverDirection {
    return this._direction
  }
  set direction(d: RTCRtpTransceiverDirection) {
    if (d === this._direction) return
    this._direction = d
    queueMicrotask(() => this.pc.onnegotiationneeded?.())
  }
}

export class FakePeerConnection {
  localDescription: RTCSessionDescriptionInit | null = null
  remoteDescription: RTCSessionDescriptionInit | null = null
  // Privato, perché ogni cambio deve far scattare l'evento: il codice ci appende
  // il restart ICE rimandato, e un finto che cambia stato in silenzio lo
  // nasconderebbe.
  #signalingState: RTCSignalingState = 'stable'
  get signalingState(): RTCSignalingState {
    return this.#signalingState
  }
  set signalingState(s: RTCSignalingState) {
    if (this.#signalingState === s) return
    this.#signalingState = s
    this.onsignalingstatechange?.()
  }
  iceConnectionState: RTCIceConnectionState = 'new'
  // `type` c'è davvero su RTCIceCandidate ma non su RTCIceCandidateInit, e
  // serve: distingue un candidate relay da uno che porta il nostro indirizzo.
  onicecandidate:
    | ((ev: { candidate: (RTCIceCandidateInit & { type?: RTCIceCandidateType }) | null }) => void)
    | null = null
  ontrack: ((ev: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null
  oniceconnectionstatechange: (() => void) | null = null
  onnegotiationneeded: (() => void) | null = null
  onsignalingstatechange: (() => void) | null = null

  addedCandidates: RTCIceCandidateInit[] = []
  addedTracks: unknown[] = []
  rollbacks = 0
  closed = false
  /** Ultima configurazione applicata: parte da quella del costruttore. */
  config: RTCConfiguration
  /** Quante volte è stata riconfigurata (recupero con relay). */
  reconfigured = 0

  constructor(config: RTCConfiguration) {
    this.config = config
  }

  setConfiguration(config: RTCConfiguration): void {
    this.config = config
    this.reconfigured++
  }

  transceivers: FakeTransceiver[] = []
  /**
   * Il peer sta inviando video sulla sua metà della m-line?
   *
   * Modella la META' REMOTA della negoziazione, che il finto non può dedurre da
   * sé: quando è false, all'applicazione della descrizione la direzione
   * corrente perde la componente di ricezione ('sendrecv' → 'sendonly',
   * 'recvonly' → 'inactive'), che è quello che un vero SDP produrrebbe.
   */
  remoteSendsVideo = false

  addTrack(track: MediaStreamTrack): FakeSender {
    this.addedTracks.push(track)
    const sender = new FakeSender(track)
    this.transceivers.push(new FakeTransceiver(sender, track.kind as 'audio' | 'video', this))
    // Nel browser aggiungere una traccia marca la sessione da rinegoziare. È
    // proprio il meccanismo su cui si appoggia l'accensione della fotocamera:
    // senza, il finto non vedrebbe mai partire il 25055.
    queueMicrotask(() => this.onnegotiationneeded?.())
    return sender
  }

  getTransceivers(): FakeTransceiver[] {
    return this.transceivers
  }

  /** Applica alla direzione corrente ciò che la negoziazione avrebbe prodotto. */
  private negozia(): void {
    // Il peer che accende la fotocamera manda un SDP con una m-line video che
    // prima non c'era: applicarlo crea da noi un transceiver in sola ricezione.
    // Senza questo il finto non saprebbe rappresentare il caso in cui è l'ALTRO
    // ad accendere, che è metà della funzione.
    if (this.remoteSendsVideo && !this.transceivers.some((t) => t.kind === 'video')) {
      this.transceivers.push(new FakeTransceiver(new FakeSender(null), 'video', this, 'recvonly'))
    }
    for (const t of this.transceivers) {
      if (t.kind !== 'video' || this.remoteSendsVideo) {
        t.currentDirection = t.direction
        continue
      }
      t.currentDirection =
        t.direction === 'sendrecv' ? 'sendonly' : t.direction === 'recvonly' ? 'inactive' : t.direction
    }
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: SDP_OFFER }
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: SDP_ANSWER }
  }
  async setLocalDescription(d?: RTCLocalSessionDescriptionInit): Promise<void> {
    if (d?.type === 'rollback') {
      // I browser veri accettano il rollback SOLO in 'have-local-offer':
      // altrove sollevano InvalidStateError. Il finto lo accettava sempre, e
      // per questo nessun test poteva accorgersi che il codice lo chiamava in
      // 'stable', un finto troppo indulgente nasconde proprio i bug che i
      // test dovrebbero trovare.
      if (this.signalingState !== 'have-local-offer') {
        throw new DOMException('Cannot rollback in stable state', 'InvalidStateError')
      }
      this.rollbacks++
      this.signalingState = 'stable'
      this.localDescription = null
      return
    }
    this.localDescription = (d ?? { type: 'offer', sdp: SDP_OFFER }) as RTCSessionDescriptionInit
    this.signalingState = this.localDescription.type === 'offer' ? 'have-local-offer' : 'stable'
    // Per CHI RISPONDE è l'applicazione della propria answer a fissare la
    // direzione corrente: è il motivo per cui il codice legge il video remoto
    // qui e non dopo setRemoteDescription.
    if (this.localDescription.type === 'answer') this.negozia()
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = d
    this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable'
    // Per chi ha fatto l'offer, è l'answer che arriva a chiudere la negoziazione.
    if (d.type === 'answer') this.negozia()
  }
  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(c)
  }
  /**
   * Percorso che le statistiche devono raccontare. `null` = nessuna coppia
   * selezionata, cioè "non lo sappiamo": è lo stato in cui l'indicatore non
   * deve muoversi.
   */
  selectedPath: 'relay' | 'host' | 'srflx' | null = null
  /**
   * Una coppia riuscita ma NON selezionata, con candidate locale relay. Serve a
   * verificare che non venga scambiata per protezione attiva.
   */
  extraSucceededRelayPair = false

  async getStats(): Promise<Map<string, unknown>> {
    const m = new Map<string, unknown>()
    if (this.extraSucceededRelayPair) {
      m.set('pair-inutilizzata', {
        type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'loc-relay-inutile',
      })
      m.set('loc-relay-inutile', { type: 'local-candidate', candidateType: 'relay' })
    }
    if (this.selectedPath) {
      m.set('transport', { type: 'transport', selectedCandidatePairId: 'pair-scelta' })
      m.set('pair-scelta', {
        type: 'candidate-pair', state: 'succeeded', nominated: true, selected: true, localCandidateId: 'loc-scelto',
      })
      m.set('loc-scelto', { type: 'local-candidate', candidateType: this.selectedPath })
    }
    return m
  }
  close(): void {
    this.closed = true
  }
  /** Simula il passaggio di stato ICE che nel browser arriva da solo. */
  setIceState(state: RTCIceConnectionState): void {
    this.iceConnectionState = state
    this.oniceconnectionstatechange?.()
  }
}

export function fakeTrack(kind: 'audio' | 'video') {
  return { kind, enabled: true, stop: vi.fn() } as unknown as MediaStreamTrack
}

export function fakeStream(video: boolean) {
  // Mutabile: la fotocamela entra ed esce dallo stream a chiamata in corso, e
  // uno stream immutabile non permetterebbe di verificarlo.
  const tracks = video ? [fakeTrack('audio'), fakeTrack('video')] : [fakeTrack('audio')]
  return {
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    addTrack: (t: MediaStreamTrack) => {
      if (!tracks.includes(t)) tracks.push(t)
    },
    removeTrack: (t: MediaStreamTrack) => {
      const i = tracks.indexOf(t)
      if (i >= 0) tracks.splice(i, 1)
    },
  } as unknown as MediaStream
}
