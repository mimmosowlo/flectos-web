import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { t } from '../i18n'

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

// Relay default per NIP-17 (kind:1059), selezionati per non richiedere AUTH
// e per copertura ampia. `nostr.wine` rimosso: AUTH challenge instabili e
// re-fetch post-AUTH 0 eventi nei log → causa rumore senza valore aggiunto.
//
// `nostr.mom` sostituisce `relay.0xchat.com` (2026-11-21): verificato che
// conserva e serve kind:1059 recenti senza AUTH, in meno di un secondo.
export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://nostr.mom',
]

// Relay che, se trovati negli store persistiti precedenti a questa versione,
// vanno rimossi una tantum (fonti di errori AUTH/timeout senza beneficio).
const DEPRECATED_RELAYS = new Set<string>([
  'wss://nostr.wine',
  'wss://nostr.bans',
  'wss://relay.nostr.band',
  // 503 continuativo, verificato il 2026-08-27 su due sessioni di test
  // indipendenti e con una richiesta diretta. Lasciarlo significa mostrare a
  // ogni utente "4/5 relay" e un warning ripetuto in console per un relay che
  // non consegna nulla. Se torna su, riaggiungerlo e' una riga.
  'wss://relay.snort.social',
  // NXDOMAIN, verificato il 2026-11-21 sui resolver pubblici di Cloudflare e
  // Google: il dominio non esiste piu'.
  'wss://relay.0xchat.com',
])

// Un relay ritirato che era un DEFAULT ha un sostituto: chi lo aveva in lista
// riceve il rimpiazzo, altrimenti la sola rimozione lascerebbe gli utenti
// esistenti con un relay in meno dei nuovi. Chi non lo aveva non riceve nulla.
const REPLACED_RELAYS: ReadonlyMap<string, string> = new Map([
  ['wss://relay.0xchat.com', 'wss://nostr.mom'],
])

/**
 * Normalizza una lista salvata: sostituisce i relay ritirati che hanno un
 * rimpiazzo, scarta quelli deprecati e non validi, toglie i doppioni
 * mantenendo l'ordine. Una lista che resta vuota torna ai default.
 */
export function migrateStoredRelays(relays: readonly string[]): string[] {
  const out = relays
    .map((url) => REPLACED_RELAYS.get(url) ?? url)
    .filter(isValidRelayUrl)
    .filter((url) => !DEPRECATED_RELAYS.has(url))
  const unique = [...new Set(out)]
  return unique.length > 0 ? unique : [...DEFAULT_RELAYS]
}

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
      if (!isValidRelayUrl(url)) throw new Error(t('relay.error.invalidUrl'))
      set((s) => ({ relays: [...new Set([...s.relays, url])] }))
    },
    removeRelay: (url) => set((s) => ({ relays: s.relays.filter(r => r !== url) })),
    resetToDefaults: () => set({ relays: DEFAULT_RELAYS })
  }),
  {
    name: 'nostr-relays',
    // Fix SEC-12: ri-valida gli URL ripristinati da localStorage, un XSS o
    // un'estensione avrebbe potuto scrivere URL malevoli prima del caricamento.
    onRehydrateStorage: () => (state) => {
      if (!state) return
      state.relays = migrateStoredRelays(state.relays)
    }
  }
))
