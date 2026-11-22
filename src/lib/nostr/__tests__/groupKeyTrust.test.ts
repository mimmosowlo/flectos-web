// Trust dei payload group_key (fix group-key injection): una chiave di gruppo
// ricevuta via DM NIP-17 va accettata solo da un admin noto, con versione
// strettamente nuova e mai in sovrascrittura; per gruppi sconosciuti serve il
// consenso esplicito (pending-invite). Vedi groupKeyTrust.ts.
import { describe, it, expect } from 'vitest'
import { evaluateIncomingGroupKey, type GroupKeyLocalState } from '../groupKeyTrust'

const ADMIN = 'a'.repeat(64)
const STRANGER = 'b'.repeat(64)
const ME = 'c'.repeat(64)
const GROUP_ID = '11111111-1111-1111-1111-111111111111'
const KEY_HEX = 'd'.repeat(64)

const payload = (over: Partial<{ groupId: string; keyHex: string; keyVersion: number }> = {}) => ({
  groupId: GROUP_ID,
  keyHex: KEY_HEX,
  keyVersion: 1,
  ...over,
})

const knownGroup = (over: Partial<GroupKeyLocalState> = {}): GroupKeyLocalState => ({
  groupExists: true,
  groupType: 'large',
  groupConfirmed: true,
  senderIsAdmin: true,
  knownKeyVersions: [1, 2],
  myPubkey: ME,
  ...over,
})

describe('groupKeyTrust, gruppo esistente in locale', () => {
  it('accetta una rotazione da admin con versione strettamente maggiore', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 3 }), ADMIN, knownGroup())
    expect(v).toEqual({ outcome: 'accept' })
  })

  it('accetta il catch-up con gap di versioni (persa una rotazione)', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 9 }), ADMIN, knownGroup())
    expect(v).toEqual({ outcome: 'accept' })
  })

  it('accetta la prima chiave per un gruppo noto senza versioni locali', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 1 }), ADMIN, knownGroup({ knownKeyVersions: [] }))
    expect(v).toEqual({ outcome: 'accept' })
  })

  it('rifiuta una chiave da un mittente che non è admin nella member list locale', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 3 }), STRANGER, knownGroup({ senderIsAdmin: false }))
    expect(v).toEqual({ outcome: 'reject', reason: 'not-admin' })
  })

  it('non attribuisce autorità ai ruoli di un gruppo non confermato', () => {
    expect(evaluateIncomingGroupKey(payload({ keyVersion: 3 }), ADMIN,
      knownGroup({ groupConfirmed: false })))
      .toEqual({ outcome: 'reject', reason: 'group-unconfirmed' })
  })

  it('il percorso delle chiavi Tipo B non può essere usato in un gruppo Tipo A', () => {
    expect(evaluateIncomingGroupKey(payload({ keyVersion: 3 }), ADMIN,
      knownGroup({ groupType: 'small', groupConfirmed: true })))
      .toEqual({ outcome: 'reject', reason: 'wrong-group-type' })
  })

  it('rifiuta la sovrascrittura di una versione esistente, anche da admin', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 2 }), ADMIN, knownGroup())
    expect(v).toEqual({ outcome: 'reject', reason: 'duplicate-version' })
  })

  it('rifiuta un downgrade sotto la versione massima nota', () => {
    // versione 1 già nota → duplicate; una versione intermedia mai vista (es. 0
    // non valido, quindi qui si testa il ramo <= max con knownKeyVersions [2,5])
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 3 }), ADMIN, knownGroup({ knownKeyVersions: [2, 5] }))
    expect(v).toEqual({ outcome: 'reject', reason: 'downgrade' })
  })

  it('rifiuta keyHex malformata (non 64 hex lowercase) anche da admin', () => {
    for (const bad of ['XYZ', 'A'.repeat(64), 'd'.repeat(63), 'd'.repeat(65), '']) {
      const v = evaluateIncomingGroupKey(payload({ keyHex: bad, keyVersion: 3 }), ADMIN, knownGroup())
      expect(v).toEqual({ outcome: 'reject', reason: 'malformed-key' })
    }
  })

  it('rifiuta keyVersion non intera o minore di 1', () => {
    for (const bad of [0, -1, 1.5, NaN]) {
      const v = evaluateIncomingGroupKey(payload({ keyVersion: bad }), ADMIN, knownGroup())
      expect(v).toEqual({ outcome: 'reject', reason: 'malformed-key' })
    }
  })

  it('la validazione formale precede il controllo admin (keyHex malformata da estraneo)', () => {
    const v = evaluateIncomingGroupKey(payload({ keyHex: 'nope', keyVersion: 3 }), STRANGER, knownGroup({ senderIsAdmin: false }))
    expect(v).toEqual({ outcome: 'reject', reason: 'malformed-key' })
  })
})

describe('groupKeyTrust, gruppo sconosciuto in locale', () => {
  const unknownGroup = (over: Partial<GroupKeyLocalState> = {}): GroupKeyLocalState => ({
    groupExists: false,
    groupType: undefined,
    groupConfirmed: false,
    senderIsAdmin: false,
    knownKeyVersions: [],
    myPubkey: ME,
    ...over,
  })

  it('esito pending-invite per un mittente terzo: niente creazione silenziosa', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 9999 }), STRANGER, unknownGroup())
    expect(v).toEqual({ outcome: 'pending-invite' })
  })

  it('pending-invite anche se il payload dichiara keyVersion 1 (attacco identico)', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 1 }), STRANGER, unknownGroup())
    expect(v).toEqual({ outcome: 'pending-invite' })
  })

  it('rifiuta anche per gruppo sconosciuto se la chiave è malformata', () => {
    const v = evaluateIncomingGroupKey(payload({ keyHex: 'zz' }), STRANGER, unknownGroup())
    expect(v).toEqual({ outcome: 'reject', reason: 'malformed-key' })
  })

  it('accetta la self-copy (nostro altro dispositivo) senza passare dal consenso', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 1 }), ME, unknownGroup())
    expect(v).toEqual({ outcome: 'accept' })
  })

  it('senza identità locale (myPubkey assente) la self-copy non è riconosciuta', () => {
    const v = evaluateIncomingGroupKey(payload({ keyVersion: 1 }), ME, unknownGroup({ myPubkey: undefined }))
    expect(v).toEqual({ outcome: 'pending-invite' })
  })
})
