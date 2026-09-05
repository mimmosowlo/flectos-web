// Finti WebRTC e MediaStream condivisi fra i test delle chiamate. Non è un file
// di test (niente suffisso .test.ts): vitest non lo raccoglie.
//
// Sta qui e non dentro un singolo test perché lo usano sia callSession.test.ts
// (che inietta la factory) sia callStore.test.ts (che invece stubba i globali del
// browser): due copie divergerebbero e i due livelli smetterebbero di testare la
// stessa cosa.
import { vi } from 'vitest'

export const SDP_OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=offer\r\n'
export const SDP_ANSWER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=answer\r\n'

export class FakePeerConnection {
  localDescription: RTCSessionDescriptionInit | null = null
  remoteDescription: RTCSessionDescriptionInit | null = null
  signalingState: RTCSignalingState = 'stable'
  iceConnectionState: RTCIceConnectionState = 'new'
  // `type` c'è davvero su RTCIceCandidate ma non su RTCIceCandidateInit, e
  // serve: distingue un candidate relay da uno che porta il nostro indirizzo.
  onicecandidate:
    | ((ev: { candidate: (RTCIceCandidateInit & { type?: RTCIceCandidateType }) | null }) => void)
    | null = null
  ontrack: ((ev: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null
  oniceconnectionstatechange: (() => void) | null = null
  onnegotiationneeded: (() => void) | null = null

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

  addTrack(track: unknown): void {
    this.addedTracks.push(track)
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
      // 'stable' — un finto troppo indulgente nasconde proprio i bug che i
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
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = d
    this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable'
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
  const tracks = video ? [fakeTrack('audio'), fakeTrack('video')] : [fakeTrack('audio')]
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream
}
