import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Fix SEC-8: URL valido = wss: con hostname non vuoto. Blocca URL malformati,
// localhost non è bloccato deliberatamente (relay self-hosted legittimi).
function isValidRelayUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'wss:' && parsed.hostname.length > 0
  } catch {
    return false
  }
}

// Relay default per NIP-17 (kind:1059) — selezionati per non richiedere AUTH
// e per copertura ampia. `nostr.wine` rimosso: AUTH challenge instabili e
// re-fetch post-AUTH 0 eventi nei log → causa rumore senza valore aggiunto.
const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://relay.snort.social',
  'wss://relay.0xchat.com',
]

// Relay che, se trovati negli store persistiti precedenti a questa versione,
// vanno rimossi una tantum (fonti di errori AUTH/timeout senza beneficio).
const DEPRECATED_RELAYS = new Set<string>([
  'wss://nostr.wine',
  'wss://nostr.bans',
  'wss://relay.nostr.band',
])

interface RelayStore {
  relays: string[]
  addRelay: (url: string) => void
  removeRelay: (url: string) => void
  resetToDefaults: () => void
}

export const useRelayStore = create<RelayStore>()(persist(
  (set) => ({
    relays: DEFAULT_RELAYS,
    addRelay: (url) => {
      if (!isValidRelayUrl(url)) throw new Error('URL relay non valido: richiesto wss://<hostname>')
      set((s) => ({ relays: [...new Set([...s.relays, url])] }))
    },
    removeRelay: (url) => set((s) => ({ relays: s.relays.filter(r => r !== url) })),
    resetToDefaults: () => set({ relays: DEFAULT_RELAYS })
  }),
  {
    name: 'nostr-relays',
    // Fix SEC-12: ri-valida gli URL ripristinati da localStorage — un XSS o
    // un'estensione avrebbe potuto scrivere URL malevoli prima del caricamento.
    onRehydrateStorage: () => (state) => {
      if (!state) return
      state.relays = state.relays
        .filter(isValidRelayUrl)
        .filter(url => !DEPRECATED_RELAYS.has(url))
      if (state.relays.length === 0) state.relays = [...DEFAULT_RELAYS]
    }
  }
))
