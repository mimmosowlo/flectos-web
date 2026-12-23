// Traduzione da esito tecnico della sessione a etichetta che l'utente legge in
// chat. Logica pura: nessun accesso a IndexedDB. Vedi callHistory.ts.
import { describe, it, expect } from 'vitest'
import { outcomeFor, buildCallRecord } from '../callHistory'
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
