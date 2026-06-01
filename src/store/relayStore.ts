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

// Sessione 15d: relay ordinati per compatibilità NIP-17 (kind:1059 senza AUTH)
// relay.nostr.band  → non richiede AUTH per kind:1059, ottimo per DM
// nos.lol           → non richiede AUTH, stabile e diffuso
// relay.primal.net  → non richiede AUTH, buona copertura
// relay.damus.io    → richiede AUTH ma molto usato nell'ecosistema
// nostr.wine        → non richiede AUTH, affidabile
const DEFAULT_RELAYS = [
  'wss://relay.nostr.band',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://nostr.wine'
]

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
      state.relays = state.relays.filter(isValidRelayUrl)
      if (state.relays.length === 0) state.relays = [...DEFAULT_RELAYS]
    }
  }
))
