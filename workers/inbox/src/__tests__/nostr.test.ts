import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { getEventId, verifyEvent, matchFilter, matchFilters, isReplaceable, isAddressable } from '../nostr'

const P = 'a'.repeat(64)
const sk = generateSecretKey()
const signed = finalizeEvent({ kind: 1, created_at: 1000, tags: [['p', P]], content: 'ciao' }, sk)

describe('verifyEvent', () => {
  it('accetta un evento valido', () => {
    expect(verifyEvent(signed)).toBe(true)
  })
  it('rifiuta id/firma manomessi o struttura errata', () => {
    expect(verifyEvent({ ...signed, content: 'alterato' })).toBe(false) // id non ricalcola
    expect(verifyEvent({ ...signed, sig: '0'.repeat(128) })).toBe(false) // firma non valida
    expect(verifyEvent(null)).toBe(false)
    expect(verifyEvent({ ...signed, tags: [['p', 123]] })).toBe(false) // tag non-stringa
  })
})

describe('getEventId', () => {
  it('deterministico e coerente con nostr-tools', () => {
    expect(getEventId(signed)).toBe(signed.id)
  })
})

describe('matchFilter', () => {
  it('ids/authors/kinds/#p/since/until + filtro vuoto', () => {
    expect(matchFilter({ kinds: [1] }, signed)).toBe(true)
    expect(matchFilter({ kinds: [4] }, signed)).toBe(false)
    expect(matchFilter({ authors: [signed.pubkey] }, signed)).toBe(true)
    expect(matchFilter({ authors: [P] }, signed)).toBe(false)
    expect(matchFilter({ ids: [signed.id] }, signed)).toBe(true)
    expect(matchFilter({ '#p': [P] }, signed)).toBe(true)
    expect(matchFilter({ '#p': ['b'.repeat(64)] }, signed)).toBe(false)
    expect(matchFilter({ since: 2000 }, signed)).toBe(false)
    expect(matchFilter({ until: 500 }, signed)).toBe(false)
    expect(matchFilter({ kinds: [1], since: 1000, until: 1000 }, signed)).toBe(true)
    expect(matchFilter({}, signed)).toBe(true)
  })
  it('matchFilters = OR tra i filtri', () => {
    expect(matchFilters([{ kinds: [4] }, { kinds: [1] }], signed)).toBe(true)
    expect(matchFilters([{ kinds: [4] }, { kinds: [5] }], signed)).toBe(false)
  })
})

describe('classi di kind', () => {
  it('replaceable/addressable', () => {
    expect(isReplaceable(0)).toBe(true)
    expect(isReplaceable(3)).toBe(true)
    expect(isReplaceable(10050)).toBe(true)
    expect(isReplaceable(1)).toBe(false)
    expect(isAddressable(30078)).toBe(true)
    expect(isAddressable(10050)).toBe(false)
  })
})
