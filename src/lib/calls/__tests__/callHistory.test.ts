// Traduzione da esito tecnico della sessione a etichetta che l'utente legge in
// chat. Logica pura: nessun accesso a IndexedDB. Vedi callHistory.ts.
import { describe, it, expect } from 'vitest'
import {
  outcomeFor,
  buildCallRecord,
  mergeCallRecord,
  serializeCallHistoryPayload,
  parseCallHistoryPayload,
  buildMissedCallTraceContent,
  parseMissedCallTrace,
  shouldSendMissedCallTrace,
  MAX_SYNCED_CALLS,
  MAX_CALL_HISTORY_PAYLOAD_BYTES,
  type CallRecord,
} from '../callHistory'
import type { CallEndInfo } from '../callSession'

const PEER = 'f'.repeat(64)

describe('outcomeFor', () => {
  it('una chiamata connessa è sempre "answered", qualunque sia il motivo di chiusura', () => {
    for (const reason of ['hangup-local', 'hangup-remote', 'failed', 'timeout'] as const) {
      expect(outcomeFor('in', reason, true)).toBe('answered')
      expect(outcomeFor('out', reason, true)).toBe('answered')
    }
  })

  it('squillo scaduto: persa da entrambi i lati', () => {
    expect(outcomeFor('in', 'timeout', false)).toBe('missed')
    expect(outcomeFor('out', 'timeout', false)).toBe('missed')
  })

  it('rifiuto esplicito: "declined" sia per chi rifiuta sia per chi è rifiutato', () => {
    expect(outcomeFor('in', 'rejected-local', false)).toBe('declined')
    expect(outcomeFor('out', 'rejected-remote', false)).toBe('declined')
  })

  it('chiusura mentre squilla: annullata per chi chiamava, persa per chi riceveva', () => {
    // Il chiamante riaggancia prima della risposta.
    expect(outcomeFor('out', 'hangup-local', false)).toBe('cancelled')
    expect(outcomeFor('in', 'hangup-remote', false)).toBe('missed')
  })

  it('guasto tecnico prima della connessione: "failed", non "missed"', () => {
    expect(outcomeFor('out', 'failed', false)).toBe('failed')
    expect(outcomeFor('in', 'failed', false)).toBe('failed')
  })
})

describe('buildCallRecord', () => {
  const end: CallEndInfo = {
    callId: 'c1',
    reason: 'hangup-local',
    durationSec: 42,
    relayUsed: true,
    addressExposed: false,
    videoEverActive: false,
    answered: true,
  }

  it('usa la pubkey del peer come conversationId (stessa convenzione dei DM)', () => {
    const r = buildCallRecord({
      callId: 'c1',
      peerPubkey: PEER,
      direction: 'out',
      media: 'video',
      startedAt: 1_700_000_000,
      end,
    })
    expect(r).toEqual({
      callId: 'c1',
      conversationId: PEER,
      peerPubkey: PEER,
      direction: 'out',
      outcome: 'answered',
      media: 'video',
      startedAt: 1_700_000_000,
      durationSec: 42,
      relayUsed: true,
      addressExposed: false,
    })
  })

  it('riporta il passaggio dal TURN, che serve all\'indicatore in chat', () => {
    const r = buildCallRecord({
      callId: 'c2',
      peerPubkey: PEER,
      direction: 'in',
      media: 'voice',
      startedAt: 1,
      end: { ...end, relayUsed: false },
    })
    expect(r.relayUsed).toBe(false)
  })

  // I due fatti vanno tenuti separati fin dallo storico: passare dal TURN non
  // significa essere rimasti nascosti, ed e' la distinzione su cui il tooltip
  // della riga in chat affermava il falso.
  it('registra l\'esposizione dell\'indirizzo separatamente dal passaggio dal TURN', () => {
    const r = buildCallRecord({
      callId: 'c3',
      peerPubkey: PEER,
      direction: 'out',
      media: 'voice',
      startedAt: 1,
      end: { ...end, relayUsed: true, addressExposed: true },
    })
    expect(r.relayUsed).toBe(true)
    expect(r.addressExposed).toBe(true)
  })
})

describe('mergeCallRecord', () => {
  const base: CallRecord = {
    callId: 'call-1234',
    conversationId: PEER,
    peerPubkey: PEER,
    direction: 'in',
    outcome: 'missed',
    media: 'voice',
    startedAt: 1000,
    durationSec: 0,
    relayUsed: false,
  }

  it('non declassa mai una chiamata risposta a persa', () => {
    const answered: CallRecord = { ...base, direction: 'out', outcome: 'answered', durationSec: 42, media: 'video', startedAt: 995, relayUsed: true }
    expect(mergeCallRecord(answered, base)).toEqual(answered)
    expect(mergeCallRecord(base, answered)).toEqual(answered)
  })

  it('rispetta la precedenza answered > declined > cancelled > missed > failed', () => {
    const order = ['failed', 'missed', 'cancelled', 'declined', 'answered'] as const
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const low: CallRecord = { ...base, outcome: order[i], direction: 'in' }
        const high: CallRecord = { ...base, outcome: order[j], direction: 'out' }
        expect(mergeCallRecord(low, high).outcome).toBe(order[j])
        expect(mergeCallRecord(low, high).direction).toBe('out')
        expect(mergeCallRecord(high, low).outcome).toBe(order[j])
        expect(mergeCallRecord(high, low).direction).toBe('out')
      }
    }
  })

  it('promuove a video, tiene max durationSec, min startedAt e OR di relayUsed', () => {
    const a: CallRecord = { ...base, media: 'voice', durationSec: 12, startedAt: 1010, relayUsed: false, addressExposed: false }
    const b: CallRecord = { ...base, media: 'video', durationSec: 30, startedAt: 1002, relayUsed: true, addressExposed: true }
    const merged = mergeCallRecord(a, b)
    expect(merged.media).toBe('video')
    expect(merged.durationSec).toBe(30)
    expect(merged.startedAt).toBe(1002)
    expect(merged.relayUsed).toBe(true)
    expect(merged.addressExposed).toBe(false)
  })
})

describe('serializeCallHistoryPayload / parseCallHistoryPayload', () => {
  it('round-trip completo e soppressione tramite cleared', () => {
    const calls: CallRecord[] = [
      { callId: 'old-call-1', conversationId: PEER, peerPubkey: PEER, direction: 'in', outcome: 'missed', media: 'voice', startedAt: 100, durationSec: 0, relayUsed: false },
      { callId: 'new-call-2', conversationId: PEER, peerPubkey: PEER, direction: 'out', outcome: 'answered', media: 'video', startedAt: 500, durationSec: 90, relayUsed: true, addressExposed: false },
    ]
    const json = serializeCallHistoryPayload(calls, { [PEER]: 200 })
    const parsed = parseCallHistoryPayload(json)
    expect(parsed).not.toBeNull()
    expect(parsed!.cleared).toEqual({ [PEER]: 200 })
    expect(parsed!.calls).toHaveLength(1)
    expect(parsed!.calls[0].callId).toBe('new-call-2')
  })

  it('rispetta il cap di 200 record e il budget UTF-8 <= 58000 byte', () => {
    const calls: CallRecord[] = Array.from({ length: 260 }, (_, i) => ({
      callId: `call-${String(i).padStart(4, '0')}-${'x'.repeat(80)}`,
      conversationId: PEER,
      peerPubkey: PEER,
      direction: 'out' as const,
      outcome: 'answered' as const,
      media: 'voice' as const,
      startedAt: 1_700_000_000 + i,
      durationSec: i,
      relayUsed: false,
      addressExposed: false,
    }))
    const json = serializeCallHistoryPayload(calls, {})
    expect(new TextEncoder().encode(json).byteLength).toBeLessThanOrEqual(MAX_CALL_HISTORY_PAYLOAD_BYTES)
    const parsed = parseCallHistoryPayload(json)
    expect(parsed).not.toBeNull()
    expect(parsed!.calls.length).toBeLessThanOrEqual(MAX_SYNCED_CALLS)
    expect(parsed!.calls[0].startedAt).toBe(1_700_000_259)
  })
})

describe('missed-call trace (kind:25056)', () => {
  it('round-trip del payload call_missed e rifiuto payload malformati', () => {
    const content = buildMissedCallTraceContent({ callId: 'trace-123456', media: 'video', startedAt: 1_700_000_123 })
    expect(parseMissedCallTrace(content, 999)).toEqual({ callId: 'trace-123456', media: 'video', startedAt: 1_700_000_123 })
    expect(parseMissedCallTrace('{"__flectosCtrl":1,"ctrl":"pin"}', 999)).toBeNull()
    expect(parseMissedCallTrace('non json', 999)).toBeNull()
    expect(parseMissedCallTrace('{"__flectosCtrl":1,"ctrl":"call_missed","callId":"short","media":"voice","startedAt":1}', 999)).toBeNull()
  })

  it('shouldSendMissedCallTrace invia solo per chiamate uscenti non risposte chiuse da timeout o hangup-local', () => {
    const baseEnd: CallEndInfo = { callId: 'c1', reason: 'timeout', durationSec: 0, relayUsed: false, addressExposed: false, videoEverActive: false, answered: false }
    expect(shouldSendMissedCallTrace('out', { ...baseEnd, reason: 'timeout' })).toBe(true)
    expect(shouldSendMissedCallTrace('out', { ...baseEnd, reason: 'hangup-local' })).toBe(true)
    expect(shouldSendMissedCallTrace('out', { ...baseEnd, reason: 'rejected-remote' })).toBe(false)
    expect(shouldSendMissedCallTrace('out', { ...baseEnd, reason: 'failed' })).toBe(false)
    expect(shouldSendMissedCallTrace('out', { ...baseEnd, reason: 'hangup-local', answered: true })).toBe(false)
    expect(shouldSendMissedCallTrace('in', { ...baseEnd, reason: 'timeout' })).toBe(false)
  })
})
