// L'inbox personale del destinatario non deve mai essere tagliata dal cap sui
// DM-relay: se sparisce, i gift wrap non le arrivano e chi ha l'inbox resta senza
// push, né event-driven né via cron, che salta di proposito quegli utenti.
// Il guasto dipendeva dal NUMERO di relay del destinatario, quindi non si sarebbe
// visto finché il suo kind:10050 fosse rimasto corto.
import { describe, it, expect } from 'vitest'
import { pickDmRelays } from '../client'

const PUB = '756080ba6223236cde4ff8332943cf9cc5ee9c696cd8fcc50138177b6d0a95f0'
const INBOX = `wss://inbox.flectos.com/${PUB}`
const normal = (n: number) => Array.from({ length: n }, (_, i) => `wss://relay${i}.example`)

describe('pickDmRelays', () => {
  it('tiene l\'inbox anche quando i relay normali saturano il cap', () => {
    // Il caso reale: 6 relay normali + inbox in coda, esattamente come la pubblica
    // publishInboxDmRelay. Col vecchio troncamento l'inbox spariva.
    const out = pickDmRelays([...normal(6), INBOX], PUB)
    expect(out).toContain(INBOX)
  })

  it('mette l\'inbox per prima, cosi\' non dipende dalla posizione nel 10050', () => {
    expect(pickDmRelays([...normal(3), INBOX], PUB)[0]).toBe(INBOX)
  })

  it('un 10050 con decine di "inbox" non ne fa aprire più di due (W-SEC-11)', () => {
    const finte = Array.from({ length: 30 }, (_, i) => `wss://finta${i}.example/${PUB}`)
    expect(pickDmRelays(finte, PUB)).toHaveLength(2)
    // Con relay normali accanto, restano due inbox e il resto del cap.
    const misti = pickDmRelays([...finte, ...normal(10)], PUB)
    expect(misti).toHaveLength(6)
    expect(misti.filter(u => u.endsWith(PUB))).toHaveLength(2)
  })

  it('rispetta il cap sui relay normali', () => {
    expect(pickDmRelays(normal(20), PUB)).toHaveLength(6)
    // Con l'inbox: resta nel cap, ma l'inbox e' dentro.
    const out = pickDmRelays([...normal(20), INBOX], PUB)
    expect(out).toHaveLength(6)
    expect(out).toContain(INBOX)
  })

  it('NON scambia per inbox propria quella di un altro pubkey', () => {
    // Anti-correlazione: `/<altra pubkey>` non deve essere promosso solo perche'
    // somiglia a un URL di inbox.
    const altrui = 'wss://inbox.flectos.com/' + 'a'.repeat(64)
    const out = pickDmRelays([...normal(6), altrui], PUB)
    expect(out).not.toContain(altrui)
  })

  it('confronta la pubkey senza distinzione di maiuscole', () => {
    const upper = `wss://inbox.flectos.com/${PUB.toUpperCase()}`
    expect(pickDmRelays([...normal(6), upper], PUB)).toContain(upper)
  })

  it('lista vuota resta vuota', () => {
    expect(pickDmRelays([], PUB)).toEqual([])
  })
})
