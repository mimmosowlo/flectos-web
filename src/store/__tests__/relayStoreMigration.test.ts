import { describe, expect, it } from 'vitest'
import { DEFAULT_RELAYS, migrateStoredRelays } from '../relayStore'

describe('migrateStoredRelays', () => {
  it('replaces the retired 0xchat relay with nostr.mom, keeping its position', () => {
    expect(migrateStoredRelays([
      'wss://nos.lol',
      'wss://relay.primal.net',
      'wss://relay.damus.io',
      'wss://relay.0xchat.com',
    ])).toEqual(DEFAULT_RELAYS)
  })

  it('does not add the replacement to a list that never had the retired relay', () => {
    expect(migrateStoredRelays(['wss://nos.lol', 'wss://my.relay.example'])).toEqual([
      'wss://nos.lol',
      'wss://my.relay.example',
    ])
  })

  it('does not duplicate the replacement when the user already has it', () => {
    expect(migrateStoredRelays(['wss://nostr.mom', 'wss://relay.0xchat.com'])).toEqual(['wss://nostr.mom'])
  })

  it('drops deprecated relays that have no replacement and invalid URLs', () => {
    expect(migrateStoredRelays(['wss://relay.snort.social', 'https://nos.lol', 'wss://nos.lol'])).toEqual([
      'wss://nos.lol',
    ])
  })

  it('falls back to the defaults when nothing usable is left', () => {
    expect(migrateStoredRelays(['wss://relay.snort.social'])).toEqual(DEFAULT_RELAYS)
    expect(migrateStoredRelays([])).toEqual(DEFAULT_RELAYS)
  })

  it('never ships a retired relay in the defaults', () => {
    expect(DEFAULT_RELAYS).not.toContain('wss://relay.0xchat.com')
    expect(migrateStoredRelays(DEFAULT_RELAYS)).toEqual(DEFAULT_RELAYS)
  })
})
