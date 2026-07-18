// Il parse dell'externalId è la spina dorsale del routing di `settle`: un errore
// qui manda un pagamento sul servizio sbagliato o lo scarta. Copre i tre formati
// (legacy 3-parti, nip05 4-parti, service 4-parti) + il caso limite name=service.
import { describe, it, expect } from 'vitest'
import { buildExternalId, parseExternalId } from '../externalId'

const PK = 'a'.repeat(64)

describe('buildExternalId', () => {
  it('nip05 genera il formato nuovo a 4 parti', () => {
    expect(buildExternalId({ service: 'nip05', name: 'alice', tier: '1y' })).toBe('flectos:nip05:alice:1y')
  })
  it('service pubkey-scoped', () => {
    expect(buildExternalId({ service: 'blossom', pubkey: PK, tier: 'base' })).toBe(`flectos:blossom:${PK}:base`)
  })
})

describe('parseExternalId — nip05', () => {
  it('legacy a 3 parti (invoice in volo)', () => {
    expect(parseExternalId('flectos:alice:5y')).toEqual({ service: 'nip05', name: 'alice', tier: '5y' })
  })
  it('nuovo a 4 parti', () => {
    expect(parseExternalId('flectos:nip05:alice:lifetime')).toEqual({
      service: 'nip05', name: 'alice', tier: 'lifetime',
    })
  })
  it('tier NIP-05 non valido -> null', () => {
    expect(parseExternalId('flectos:alice:2y')).toBeNull()
    expect(parseExternalId('flectos:nip05:alice:2y')).toBeNull()
  })
  it('nome vuoto -> null', () => {
    expect(parseExternalId('flectos::1y')).toBeNull()
  })
})

describe('parseExternalId — service pubkey-scoped', () => {
  it('blossom/inbox/push con pubkey hex64 e tier', () => {
    expect(parseExternalId(`flectos:blossom:${PK}:base`)).toEqual({ service: 'blossom', pubkey: PK, tier: 'base' })
    expect(parseExternalId(`flectos:inbox:${PK}:base_1m`)).toEqual({ service: 'inbox', pubkey: PK, tier: 'base_1m' })
    expect(parseExternalId(`flectos:push:${PK}:standalone`)).toEqual({ service: 'push', pubkey: PK, tier: 'standalone' })
  })
  it('pubkey normalizzata a lowercase', () => {
    const upper = 'A'.repeat(64)
    expect(parseExternalId(`flectos:blossom:${upper}:base`)).toEqual({ service: 'blossom', pubkey: PK, tier: 'base' })
  })
  it('pubkey non hex64 -> null', () => {
    expect(parseExternalId('flectos:blossom:short:base')).toBeNull()
    expect(parseExternalId(`flectos:blossom:${'z'.repeat(64)}:base`)).toBeNull()
  })
  it('tier vuoto -> null', () => {
    expect(parseExternalId(`flectos:blossom:${PK}:`)).toBeNull()
  })
  it('service sconosciuto -> null', () => {
    expect(parseExternalId(`flectos:backup:${PK}:base`)).toBeNull()
    expect(parseExternalId(`flectos:foo:${PK}:base`)).toBeNull()
  })
})

describe('parseExternalId — casi limite e disambiguazione', () => {
  it('nome NIP-05 uguale a un service resta nip05 (3 parti vs 4)', () => {
    // Legacy: name="inbox" è un nome NIP-05, NON il service inbox.
    expect(parseExternalId('flectos:inbox:1y')).toEqual({ service: 'nip05', name: 'inbox', tier: '1y' })
  })
  it('prefisso errato -> null', () => {
    expect(parseExternalId('other:nip05:alice:1y')).toBeNull()
  })
  it('null/undefined/vuoto -> null', () => {
    expect(parseExternalId(null)).toBeNull()
    expect(parseExternalId(undefined)).toBeNull()
    expect(parseExternalId('')).toBeNull()
  })
  it('numero di parti fuori range -> null', () => {
    expect(parseExternalId('flectos')).toBeNull()
    expect(parseExternalId('flectos:blossom')).toBeNull()
    expect(parseExternalId(`flectos:blossom:${PK}:1y:extra`)).toBeNull()
  })
})
