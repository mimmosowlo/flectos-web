// Formato di wire NIP-AC (kind 25050-25055): costruzione e validazione.
// La validazione è la superficie esposta a un peer arbitrario, chiunque conosca
// la nostra pubkey può spedirci un wrap, quindi i casi negativi contano quanto
// il round trip. Vedi nipAC.ts.
import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import {
  buildOffer,
  buildAnswer,
  buildCandidate,
  buildHangup,
  buildReject,
  buildRenegotiate,
  parseSignal,
  isCallSignalKind,
  newCallId,
  MAX_SDP_BYTES, MAX_INBAND_CANDIDATES,
  MAX_CANDIDATE_BYTES,
  KIND_CALL_OFFER,
  KIND_CALL_ANSWER,
  KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP,
  KIND_CALL_REJECT,
  KIND_CALL_RENEGOTIATE,
} from '../nipAC'

const ALICE_SK = generateSecretKey()
const ALICE = getPublicKey(ALICE_SK)
const BOB_SK = generateSecretKey()
const BOB = getPublicKey(BOB_SK)

const CALL_ID = '550e8400-e29b-41d4-a716-446655440000'
const SDP = 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=rtpmap:111 opus/48000/2\r\n'

// Firma il template come farebbe il mittente reale, così parseSignal riceve un
// Event completo (con pubkey) e non un template.
const sign = (t: EventTemplate): Event => finalizeEvent(t, ALICE_SK)

const tag = (e: EventTemplate | Event, name: string) =>
  e.tags.find((x) => x[0] === name)?.[1]

describe('nipAC, costruzione', () => {
  it('offer porta call-id, p, alt e call-type, con l\'SDP nel content', () => {
    const t = buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP, callType: 'video' })
    expect(t.kind).toBe(KIND_CALL_OFFER)
    expect(t.content).toBe(SDP)
    expect(tag(t, 'p')).toBe(BOB)
    expect(tag(t, 'call-id')).toBe(CALL_ID)
    expect(tag(t, 'call-type')).toBe('video')
    expect(tag(t, 'alt')).toBeTruthy()
  })

  it('answer e renegotiate non portano call-type', () => {
    for (const t of [
      buildAnswer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP }),
      buildRenegotiate({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP }),
    ]) {
      expect(tag(t, 'call-type')).toBeUndefined()
      expect(tag(t, 'call-id')).toBe(CALL_ID)
    }
  })

  it('hangup e reject hanno content vuoto e nessun tag "reason" inventato', () => {
    for (const t of [
      buildHangup({ callId: CALL_ID, recipientPubkey: BOB }),
      buildReject({ callId: CALL_ID, recipientPubkey: BOB }),
    ]) {
      expect(t.content).toBe('')
      expect(tag(t, 'reason')).toBeUndefined()
    }
  })

  it('candidate serializza SOLO candidate/sdpMid/sdpMLineIndex', () => {
    const t = buildCandidate({
      callId: CALL_ID,
      recipientPubkey: BOB,
      // Un RTCIceCandidate reale porta anche address/port/relatedAddress: non
      // devono finire sul wire, sono già dentro la stringa `candidate`.
      candidate: {
        candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx',
        sdpMid: '0',
        sdpMLineIndex: 0,
        usernameFragment: 'segreto',
      } as RTCIceCandidateInit,
    })
    expect(Object.keys(JSON.parse(t.content)).sort()).toEqual([
      'candidate',
      'sdpMLineIndex',
      'sdpMid',
    ])
  })

  it('created_at è adesso, non randomizzato all\'indietro come NIP-59', () => {
    const now = Math.floor(Date.now() / 1000)
    const t = buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP, callType: 'voice' })
    expect(Math.abs(t.created_at - now)).toBeLessThanOrEqual(2)
  })

  it('newCallId genera id distinti e accettati dal validatore', () => {
    const a = newCallId()
    const b = newCallId()
    expect(a).not.toBe(b)
    const ev = sign(buildHangup({ callId: a, recipientPubkey: BOB }))
    expect(parseSignal(ev, BOB).callId).toBe(a)
  })

  it('isCallSignalKind copre 25050-25055 e nient\'altro', () => {
    for (const k of [25050, 25051, 25052, 25053, 25054, 25055]) {
      expect(isCallSignalKind(k)).toBe(true)
    }
    for (const k of [25049, 25056, 1059, 21059, 14]) {
      expect(isCallSignalKind(k)).toBe(false)
    }
  })
})

describe('nipAC, parseSignal, casi validi', () => {
  it('offer: round trip completo', () => {
    const s = parseSignal(
      sign(buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP, callType: 'video' })),
      BOB,
    )
    expect(s).toMatchObject({
      kind: KIND_CALL_OFFER,
      callId: CALL_ID,
      senderPubkey: ALICE,
      recipientPubkey: BOB,
      callType: 'video',
      sdp: SDP,
    })
  })

  it('answer e renegotiate espongono l\'SDP', () => {
    for (const [t, kind] of [
      [buildAnswer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP }), KIND_CALL_ANSWER],
      [buildRenegotiate({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP }), KIND_CALL_RENEGOTIATE],
    ] as const) {
      const s = parseSignal(sign(t), BOB)
      expect(s.kind).toBe(kind)
      expect(s.sdp).toBe(SDP)
      expect(s.callType).toBeUndefined()
    }
  })

  it('candidate: torna un RTCIceCandidateInit utilizzabile', () => {
    const init = { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMid: '0', sdpMLineIndex: 0 }
    const s = parseSignal(sign(buildCandidate({ callId: CALL_ID, recipientPubkey: BOB, candidate: init })), BOB)
    expect(s.kind).toBe(KIND_CALL_CANDIDATE)
    expect(s.candidate).toEqual(init)
  })

  it('candidate vuoto (fine raccolta ICE) è valido', () => {
    const s = parseSignal(
      sign(buildCandidate({ callId: CALL_ID, recipientPubkey: BOB, candidate: { candidate: '' } })),
      BOB,
    )
    expect(s.candidate?.candidate).toBe('')
  })

  it('hangup e reject non portano sdp né candidate', () => {
    for (const [t, kind] of [
      [buildHangup({ callId: CALL_ID, recipientPubkey: BOB }), KIND_CALL_HANGUP],
      [buildReject({ callId: CALL_ID, recipientPubkey: BOB }), KIND_CALL_REJECT],
    ] as const) {
      const s = parseSignal(sign(t), BOB)
      expect(s.kind).toBe(kind)
      expect(s.sdp).toBeUndefined()
      expect(s.candidate).toBeUndefined()
    }
  })

  it('accetta più tag "p" (forma delle chiamate di gruppo) se ci siamo dentro', () => {
    const t = buildHangup({ callId: CALL_ID, recipientPubkey: 'f'.repeat(64) })
    t.tags.push(['p', BOB])
    expect(parseSignal(sign(t), BOB).recipientPubkey).toBe(BOB)
  })
})

describe('nipAC, parseSignal, casi da rifiutare', () => {
  const expectReject = (t: EventTemplate, self = BOB) =>
    expect(() => parseSignal(sign(t), self)).toThrow()

  it('kind fuori dal range di signaling', () => {
    expectReject({ kind: 14, content: '', created_at: 0, tags: [['p', BOB], ['call-id', CALL_ID]] })
  })

  it('evento indirizzato a un altro', () => {
    expectReject(buildHangup({ callId: CALL_ID, recipientPubkey: 'a'.repeat(64) }))
  })

  it('call-id assente, vuoto o con caratteri fuori charset', () => {
    for (const bad of [undefined, '', 'x', 'a'.repeat(65), 'id con spazi', '../../etc']) {
      const t = buildHangup({ callId: CALL_ID, recipientPubkey: BOB })
      t.tags = t.tags.filter((x) => x[0] !== 'call-id')
      if (bad !== undefined) t.tags.push(['call-id', bad])
      expectReject(t)
    }
  })

  it('offer senza call-type o con call-type non previsto', () => {
    for (const bad of [undefined, 'audio', 'VIDEO', '']) {
      const t = buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP, callType: 'voice' })
      t.tags = t.tags.filter((x) => x[0] !== 'call-type')
      if (bad !== undefined) t.tags.push(['call-type', bad])
      expectReject(t)
    }
  })

  it('SDP che non è un SDP', () => {
    for (const bad of ['', 'ciao', '{"json":true}', '<html>']) {
      expectReject(buildAnswer({ callId: CALL_ID, recipientPubkey: BOB, sdp: bad }))
    }
  })

  it('SDP oltre il cap', () => {
    const enorme = 'v=0\r\n' + 'a'.repeat(MAX_SDP_BYTES + 1)
    expectReject(buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: enorme, callType: 'voice' }))
  })

  // F-47: pinning delle m-line e candidate in-band.
  it('SDP con m-line non ammessa, duplicata o assente', () => {
    expectReject(buildOffer({
      callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
      // un data channel non è qualcosa che una chiamata NIP-AC negozia
      sdp: SDP + 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
    }))
    expectReject(buildOffer({
      callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
      sdp: SDP + 'm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\n',
    }))
    expectReject(buildAnswer({ callId: CALL_ID, recipientPubkey: BOB, sdp: 'v=0\r\ns=-\r\n' }))
  })

  it('candidate in-band: malformato o oltre il cap', () => {
    expectReject(buildOffer({
      callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
      sdp: SDP + 'a=candidate:garbage non-structurato\r\n',
    }))
    const tanti = SDP + Array.from({ length: MAX_INBAND_CANDIDATES + 1 }, (_, i) =>
      `a=candidate:${i} 1 udp 2130706431 192.168.1.${(i % 250) + 1} ${50000 + i} typ host`).join('\r\n') + '\r\n'
    expectReject(buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: tanti, callType: 'voice' }))
    // ...mentre uno legittimamente in-band (ICE vanilla) passa
    const ok = parseSignal(
      sign(buildOffer({
        callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
        sdp: SDP + 'a=candidate:1 1 udp 2130706431 192.168.1.4 50000 typ host\r\n',
      })),
      BOB,
    )
    expect(ok.kind).toBe(KIND_CALL_OFFER)
  })

  it('candidate: JSON malformato, non oggetto, o campo candidate mancante', () => {
    for (const bad of ['non json', '"stringa"', '123', 'null', '{}', '{"candidate":42}']) {
      const t = buildHangup({ callId: CALL_ID, recipientPubkey: BOB })
      expectReject({ ...t, kind: KIND_CALL_CANDIDATE, content: bad })
    }
  })

  it('candidate: sdpMid o sdpMLineIndex di tipo sbagliato', () => {
    for (const bad of [
      '{"candidate":"c","sdpMid":0}',
      '{"candidate":"c","sdpMLineIndex":"0"}',
    ]) {
      const t = buildHangup({ callId: CALL_ID, recipientPubkey: BOB })
      expectReject({ ...t, kind: KIND_CALL_CANDIDATE, content: bad })
    }
  })

  it('candidate oltre il cap', () => {
    const t = buildHangup({ callId: CALL_ID, recipientPubkey: BOB })
    const enorme = JSON.stringify({ candidate: 'a'.repeat(MAX_CANDIDATE_BYTES) })
    expectReject({ ...t, kind: KIND_CALL_CANDIDATE, content: enorme })
  })

  it('SDP con CR isolato non può nascondere m-line non ammesse', () => {
    expectReject(buildOffer({
      callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
      sdp: SDP + 'a=ice-options:trickle\rm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
    }))
    expectReject(buildOffer({
      callId: CALL_ID, recipientPubkey: BOB, callType: 'voice',
      sdp: SDP + 'a=ice-options:trickle\ra=candidate:garbage bad\r\n',
    }))
  })

  it('candidate trickle: rifiuta forma non valida, CRLF injection, sdpMid/sdpMLineIndex fuori limiti', () => {
    for (const bad of [
      { candidate: 'non-un-candidato' },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx\r\na=ext:evil' },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMid: '0\r\nX:1' },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMid: 'a'.repeat(65) },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMLineIndex: -1 },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMLineIndex: 17 },
      { candidate: 'candidate:1 1 udp 1 203.0.113.1 44323 typ srflx', sdpMLineIndex: 1.5 },
    ]) {
      const t = buildHangup({ callId: CALL_ID, recipientPubkey: BOB })
      expectReject({ ...t, kind: KIND_CALL_CANDIDATE, content: JSON.stringify(bad) })
    }
  })
})
