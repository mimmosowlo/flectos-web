import { describe, expect, it } from 'vitest'
import { DEFAULT_FLECTOS_RELAYS, resolveRelays } from '../relays'
import { DEFAULT_RELAYS } from '../../../src/store/relayStore'

describe('resolveRelays', () => {
  it('serves the defaults when nothing is stored or the JSON is corrupt', () => {
    expect(resolveRelays(null)).toEqual(DEFAULT_FLECTOS_RELAYS)
    expect(resolveRelays('{not json')).toEqual(DEFAULT_FLECTOS_RELAYS)
  })

  it('rewrites a list saved before 0xchat died, so senders are not pointed at NXDOMAIN', () => {
    const saved = JSON.stringify(['wss://nos.lol', 'wss://relay.0xchat.com', 'wss://relay.snort.social'])
    expect(resolveRelays(saved)).toEqual(['wss://nos.lol', 'wss://nostr.mom'])
  })

  it('keeps a user-chosen list untouched when nothing in it is retired', () => {
    const saved = JSON.stringify(['wss://my.relay.example', 'wss://nos.lol'])
    expect(resolveRelays(saved)).toEqual(['wss://my.relay.example', 'wss://nos.lol'])
  })

  it('falls back to the defaults when only retired relays without replacement were saved', () => {
    expect(resolveRelays(JSON.stringify(['wss://relay.snort.social']))).toEqual(DEFAULT_FLECTOS_RELAYS)
  })

  it('publishes the same default set the client writes to', () => {
    expect([...DEFAULT_FLECTOS_RELAYS]).toEqual(DEFAULT_RELAYS)
  })
})
