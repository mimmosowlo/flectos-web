import { afterEach, describe, expect, it, vi } from 'vitest'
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

// Il ritiro dei relay e' una migrazione UNA TANTUM, legata alla versione
// della lista salvata. Prima girava a ogni caricamento e cancellava in
// silenzio un relay ritirato che l'utente aveva riaggiunto apposta.
describe('useRelayStore: migrazione una tantum', () => {
  const KEY = 'nostr-relays'

  async function caricaCon(salvato: unknown) {
    const mem = new Map<string, string>()
    if (salvato !== undefined) mem.set(KEY, JSON.stringify(salvato))
    // zustand persist legge `window.localStorage`: in Node non c'e'.
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v) },
      removeItem: (k: string) => { mem.delete(k) },
    } })
    vi.resetModules()
    const mod = await import('../relayStore')
    await mod.useRelayStore.persist.rehydrate()
    return { mod, salvatoOra: () => JSON.parse(mem.get(KEY) ?? 'null') as { state: { relays: string[] }, version: number } }
  }

  afterEach(() => { vi.unstubAllGlobals() })

  it('una lista salvata prima della versione 1 riceve la sostituzione', async () => {
    const { mod } = await caricaCon({ state: { relays: ['wss://nos.lol', 'wss://relay.0xchat.com', 'wss://relay.snort.social'] }, version: 0 })
    expect(mod.useRelayStore.getState().relays).toEqual(['wss://nos.lol', 'wss://nostr.mom'])
  })

  it('un relay ritirato riaggiunto dall\'utente sopravvive al ricaricamento', async () => {
    const primo = await caricaCon(undefined)
    primo.mod.useRelayStore.getState().addRelay('wss://relay.0xchat.com')
    const salvato = primo.salvatoOra()
    expect(salvato.version).toBe(primo.mod.RELAY_STORE_VERSION)

    const secondo = await caricaCon(salvato)
    expect(secondo.mod.useRelayStore.getState().relays).toContain('wss://relay.0xchat.com')
  })

  it('a ogni caricamento restano il controllo URL (SEC-12) e il ritorno ai default', async () => {
    const { mod } = await caricaCon({ state: { relays: ['javascript:alert(1)', 'wss://nos.lol', 'wss://nos.lol'] }, version: 1 })
    expect(mod.useRelayStore.getState().relays).toEqual(['wss://nos.lol'])
    const vuoto = await caricaCon({ state: { relays: 'non-un-array' }, version: 1 })
    expect(vuoto.mod.useRelayStore.getState().relays).toEqual(DEFAULT_RELAYS)
  })
})
