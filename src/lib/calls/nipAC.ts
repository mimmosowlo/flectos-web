// NIP-AC, "P2P Voice and Video calls over WebRTC".
// Costruzione e validazione degli eventi di signaling (kind 25050-25055).
//
// Spec: PR nostr-protocol/nips#2301 (draft, NON mergiata). Il pin del commit usato
// è in docs/nip-ac-pin.md: prima di ogni release che tocca le chiamate, ri-diffare
// la PR contro quel pin. I kind e i nomi dei tag possono ancora cambiare, e questo
// file è l'unico punto in cui il formato di wire è codificato: il resto del codice
// chiamate parla solo di CallSignal.
//
// Forma degli eventi (dalla spec, verbatim nei tag):
//   25050 offer        content = SDP    tag call-type = "voice" | "video"
//   25051 answer       content = SDP
//   25052 candidate    content = JSON {candidate, sdpMid, sdpMLineIndex}
//   25053 hangup       content = ""
//   25054 reject       content = ""
//   25055 renegotiate  content = SDP
// Tag obbligatori su tutti: ["p", <destinatario>], ["call-id", <uuid>], ["alt", <testo>].
//
// Questi eventi NON vanno mai pubblicati in chiaro: viaggiano dentro un wrap
// ephemeral kind:21059 (vedi ephemeralWrap.ts).

import type { Event, EventTemplate } from 'nostr-tools'
import { randomUUID } from '../uuid'

export const KIND_CALL_OFFER = 25050
export const KIND_CALL_ANSWER = 25051
export const KIND_CALL_CANDIDATE = 25052
export const KIND_CALL_HANGUP = 25053
export const KIND_CALL_REJECT = 25054
export const KIND_CALL_RENEGOTIATE = 25055

export const CALL_SIGNAL_KINDS = [
  KIND_CALL_OFFER,
  KIND_CALL_ANSWER,
  KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP,
  KIND_CALL_REJECT,
  KIND_CALL_RENEGOTIATE,
] as const

export type CallSignalKind = (typeof CALL_SIGNAL_KINDS)[number]
export type CallType = 'voice' | 'video'

// Limiti difensivi: il contenuto arriva da un peer che non controlliamo e finisce
// dentro setRemoteDescription/addIceCandidate. Un SDP reale sta sotto i 10 KB anche
// con molti candidate in-band; 32 KB è largo il doppio del necessario e taglia
// comunque i payload assurdi prima che tocchino WebRTC.
export const MAX_SDP_BYTES = 32 * 1024
// Tetto sui candidate ICE infilati dentro l'SDP invece che via trickle: un
// SDP pieno di vanilla-ICE ne ha poche decine; centinaia sono spazzatura.
export const MAX_INBAND_CANDIDATES = 50
export const MAX_CANDIDATE_BYTES = 2 * 1024

const CALL_ID_RE = /^[A-Za-z0-9._-]{8,64}$/
const HEX64_RE = /^[0-9a-f]{64}$/

export interface CallSignal {
  kind: CallSignalKind
  callId: string
  /** Mittente reale: pubkey dell'evento interno firmato. */
  senderPubkey: string
  /** Destinatario dal tag "p". In 1:1 coincide con la nostra pubkey. */
  recipientPubkey: string
  createdAt: number
  /** Solo 25050. */
  callType?: CallType
  /** 25050 | 25051 | 25055. */
  sdp?: string
  /** Solo 25052. */
  candidate?: RTCIceCandidateInit
}

export function newCallId(): string {
  return randomUUID()
}

export function isCallSignalKind(kind: number): kind is CallSignalKind {
  return (CALL_SIGNAL_KINDS as readonly number[]).includes(kind)
}

// ── Costruzione ───────────────────────────────────────────────────────────────
//
// created_at = adesso, sempre. La randomizzazione all'indietro di NIP-59 qui
// sarebbe attiva: gli eventi di signaling sono ordinati fra loro (offer prima di
// answer prima dei candidate) e un timestamp inventato rompe sia l'ordinamento sia
// la finestra di validità che il ricevente applica (vedi parseSignal).

function baseTags(callId: string, recipientPubkey: string, alt: string): string[][] {
  return [
    ['p', recipientPubkey],
    ['call-id', callId],
    ['alt', alt],
  ]
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000)
}

export function buildOffer(params: {
  callId: string
  recipientPubkey: string
  sdp: string
  callType: CallType
}): EventTemplate {
  return {
    kind: KIND_CALL_OFFER,
    content: params.sdp,
    created_at: nowSec(),
    tags: [
      ...baseTags(params.callId, params.recipientPubkey, 'WebRTC call offer'),
      ['call-type', params.callType],
    ],
  }
}

export function buildAnswer(params: {
  callId: string
  recipientPubkey: string
  sdp: string
}): EventTemplate {
  return {
    kind: KIND_CALL_ANSWER,
    content: params.sdp,
    created_at: nowSec(),
    tags: baseTags(params.callId, params.recipientPubkey, 'WebRTC call answer'),
  }
}

export function buildCandidate(params: {
  callId: string
  recipientPubkey: string
  candidate: RTCIceCandidateInit
}): EventTemplate {
  // Solo i tre campi previsti dalla spec: un RTCIceCandidate del browser porta con
  // sé anche address/port/relatedAddress già estratti, e serializzarli tutti
  // duplicherebbe in chiaro (verso il peer) dati che stanno già nella stringa.
  const payload = {
    candidate: params.candidate.candidate ?? '',
    sdpMid: params.candidate.sdpMid ?? null,
    sdpMLineIndex: params.candidate.sdpMLineIndex ?? null,
  }
  return {
    kind: KIND_CALL_CANDIDATE,
    content: JSON.stringify(payload),
    created_at: nowSec(),
    tags: baseTags(params.callId, params.recipientPubkey, 'WebRTC ICE candidate'),
  }
}

export function buildHangup(params: { callId: string; recipientPubkey: string }): EventTemplate {
  return {
    kind: KIND_CALL_HANGUP,
    content: '',
    created_at: nowSec(),
    tags: baseTags(params.callId, params.recipientPubkey, 'WebRTC call hangup'),
  }
}

export function buildReject(params: { callId: string; recipientPubkey: string }): EventTemplate {
  // La spec non prevede un tag "reason": il motivo del rifiuto NON va inventato qui.
  // Se serve distinguere "occupato" da "rifiutato", è UI locale del chiamante.
  return {
    kind: KIND_CALL_REJECT,
    content: '',
    created_at: nowSec(),
    tags: baseTags(params.callId, params.recipientPubkey, 'WebRTC call rejection'),
  }
}

export function buildRenegotiate(params: {
  callId: string
  recipientPubkey: string
  sdp: string
}): EventTemplate {
  return {
    kind: KIND_CALL_RENEGOTIATE,
    content: params.sdp,
    created_at: nowSec(),
    tags: baseTags(params.callId, params.recipientPubkey, 'WebRTC call renegotiation'),
  }
}

// ── Validazione ───────────────────────────────────────────────────────────────

function tagValue(tags: string[][], name: string): string | undefined {
  const t = tags.find((x) => x[0] === name)
  return typeof t?.[1] === 'string' ? t[1] : undefined
}

function assertSdp(content: string, kindName: string): string {
  if (content.length > MAX_SDP_BYTES) {
    throw new Error(`${kindName}: SDP oltre ${MAX_SDP_BYTES} byte`)
  }
  // Ogni SDP valido inizia con la riga di versione "v=0". È un controllo da due
  // soldi che scarta il grosso della spazzatura prima di setRemoteDescription.
  if (!content.startsWith('v=0')) throw new Error(`${kindName}: contenuto non è un SDP`)
  // F-47: pinning delle m-line e validazione dei candidate in-band. L'SDP è
  // firmato dal peer autenticato e il fingerprint DTLS viaggia dentro di lui,
  // quindi il media non si può dirottare: ma un peer ostile può farci
  // negoziare media che non aspettavamo (m=application, o una terza m-line) o
  // infilare candidate nell'SDP, dietro il percorso trickle dove vengono
  // controllati uno per uno. Accettiamo solo audio e al più un video, ciò che
  // NIP-AC produce, e i candidate in-band (che un client ICE "vanilla" come
  // un'estensione Nostr diversa può legittimamente usare) passano lo stesso
  // controllo di forma del trickle, non un bypass silenzioso.
  const visti = new Set<string>()
  let inBand = 0
  for (const line of content.split(/\r\n|\r|\n/)) {
    if (line.startsWith('a=candidate:')) {
      if (++inBand > MAX_INBAND_CANDIDATES) {
        throw new Error(`${kindName}: troppi candidate in-band`)
      }
      // Stessa famiglia di controlli di parseCandidate: forma structurata
      // (foundation, component, protocol, priority, address, port, typ).
      if (!ICE_CANDIDATE_RE.test(line)) {
        throw new Error(`${kindName}: candidate in-band malformato`)
      }
      continue
    }
    if (!line.startsWith('m=')) continue
    const media = line.slice(2).split(' ')[0]
    if (media !== 'audio' && media !== 'video') {
      throw new Error(`${kindName}: m-line non ammessa "${media}"`)
    }
    if (visti.has(media)) throw new Error(`${kindName}: m-line "${media}" duplicata`)
    visti.add(media)
  }
  if (visti.size === 0) throw new Error(`${kindName}: nessuna m-line nell'SDP`)
  return content
}

const ICE_CANDIDATE_RE = /^(?:a=)?candidate:\S+\s+\d+\s+(?:udp|tcp)\s+\d+\s+\S+\s+\d+\s+typ\s+[a-z]+(?:\s|$)/i
const MAX_SDP_MID_LEN = 64
const MAX_SDP_MLINE_INDEX = 16

function parseCandidate(content: string): RTCIceCandidateInit {
  if (content.length > MAX_CANDIDATE_BYTES) {
    throw new Error(`candidate: oltre ${MAX_CANDIDATE_BYTES} byte`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch {
    throw new Error('candidate: contenuto non è JSON')
  }
  if (typeof raw !== 'object' || raw === null) throw new Error('candidate: JSON non è un oggetto')
  const o = raw as Record<string, unknown>
  if (typeof o.candidate !== 'string') throw new Error('candidate: campo "candidate" mancante')
  if (/[\r\n]/.test(o.candidate)) throw new Error('candidate: newlines not allowed')
  if (o.candidate !== '' && !ICE_CANDIDATE_RE.test(o.candidate)) {
    throw new Error('candidate: invalid ICE format')
  }
  const sdpMid = o.sdpMid
  const sdpMLineIndex = o.sdpMLineIndex
  if (sdpMid != null) {
    if (typeof sdpMid !== 'string' || sdpMid.length > MAX_SDP_MID_LEN || /[\r\n]/.test(sdpMid)) {
      throw new Error('candidate: sdpMid non valido')
    }
  }
  if (sdpMLineIndex != null) {
    if (
      typeof sdpMLineIndex !== 'number' ||
      !Number.isInteger(sdpMLineIndex) ||
      sdpMLineIndex < 0 ||
      sdpMLineIndex > MAX_SDP_MLINE_INDEX
    ) {
      throw new Error('candidate: sdpMLineIndex non valido')
    }
  }
  // Un candidate vuoto ("") è legittimo: segnala la fine della raccolta ICE.
  return {
    candidate: o.candidate,
    sdpMid: (sdpMid as string | null | undefined) ?? null,
    sdpMLineIndex: (sdpMLineIndex as number | null | undefined) ?? null,
  }
}

/**
 * Valida un evento di signaling già decifrato e con firma verificata, e lo
 * traduce in CallSignal. Lancia su qualsiasi anomalia: il chiamante deve trattare
 * l'eccezione come "evento da ignorare", non come errore da mostrare all'utente - 
 * chiunque può spedirci spazzatura dentro un wrap.
 *
 * `selfPubkey` è la nostra identità: un evento che non è indirizzato a noi non va
 * processato nemmeno se il relay ce l'ha consegnato.
 */
export function parseSignal(inner: Event, selfPubkey: string): CallSignal {
  if (!isCallSignalKind(inner.kind)) throw new Error(`kind non di signaling: ${inner.kind}`)
  if (!HEX64_RE.test(inner.pubkey)) throw new Error('pubkey mittente non valida')

  const tags = Array.isArray(inner.tags) ? inner.tags : []
  const callId = tagValue(tags, 'call-id')
  if (!callId || !CALL_ID_RE.test(callId)) throw new Error('call-id assente o non valido')

  // In 1:1 il tag "p" è uno solo; la spec ne prevede uno per membro nelle chiamate
  // di gruppo, quindi si cerca la propria pubkey fra tutti invece di leggere il primo.
  const recipients = tags.filter((t) => t[0] === 'p').map((t) => t[1])
  if (!recipients.includes(selfPubkey)) throw new Error('evento non indirizzato a noi')

  const content = typeof inner.content === 'string' ? inner.content : ''

  const signal: CallSignal = {
    kind: inner.kind,
    callId,
    senderPubkey: inner.pubkey,
    recipientPubkey: selfPubkey,
    createdAt: inner.created_at,
  }

  switch (inner.kind) {
    case KIND_CALL_OFFER: {
      const callType = tagValue(tags, 'call-type')
      if (callType !== 'voice' && callType !== 'video') {
        throw new Error('offer: call-type assente o non valido')
      }
      signal.callType = callType
      signal.sdp = assertSdp(content, 'offer')
      break
    }
    case KIND_CALL_ANSWER:
      signal.sdp = assertSdp(content, 'answer')
      break
    case KIND_CALL_RENEGOTIATE:
      signal.sdp = assertSdp(content, 'renegotiate')
      break
    case KIND_CALL_CANDIDATE:
      signal.candidate = parseCandidate(content)
      break
    case KIND_CALL_HANGUP:
    case KIND_CALL_REJECT:
      // content vuoto per spec; se il peer ci mette qualcosa lo ignoriamo.
      break
  }

  return signal
}
