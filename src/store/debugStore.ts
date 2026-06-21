import { create } from 'zustand'

// Sessione 19: store diagnostico in-memory per BUG-20.
// Registra ogni evento kind:1059 visto dalla subscription, per capire
// — senza DevTools — se gli eventi arrivano in fase live (post-EOSE)
// o solo come storici. Nessun dato sensibile: solo id, timestamp, fase.
// Sessione 20: aggiunto tracciamento AUTH NIP-42 per-relay e metodo di
// login, per diagnosticare dall'iPad (senza console) perché un relay
// con NIP-42 non consegna i kind:1059.

export interface DebugEvent {
  id: string              // event.id (Gift Wrap kind:1059)
  receivedAt: number      // unix: quando l'app l'ha ricevuto
  createdAt: number       // unix: created_at dichiarato nell'evento
  phase: 'stored' | 'live' // prima o dopo l'EOSE
  relayHint: string       // 'sub' (subscription) | 'refetch' (post-AUTH)
}

interface DebugLogEntry {
  ts: number
  text: string
}

export interface Nip46LogEntry {
  ts: number
  level: 'info' | 'error'
  text: string
}

// Sessione 20 (BUG-20): stato AUTH NIP-42 di un singolo relay.
export type AuthState = 'idle' | 'requested' | 'ok' | 'failed'

export interface RelayAuthInfo {
  url: string
  auth: AuthState
  error?: string         // messaggio se auth === 'failed'
}

// Sessione 20 (BUG-20): come l'AUTH NIP-42 può essere firmata.
// 'none' = nessun metodo → i relay con NIP-42 non serviranno i kind:1059.
export type AuthMethod = 'privkey' | 'worker' | 'nip07' | 'nip46' | 'none'

interface DebugStore {
  enabled: boolean
  events: DebugEvent[]
  logs: DebugLogEntry[]
  eosePassed: boolean
  authMethod: AuthMethod          // Sessione 20
  relays: RelayAuthInfo[]         // Sessione 20: stato AUTH per relay
  toggle: () => void
  markEose: () => void
  markSubStart: (relayUrls: string[], method: AuthMethod) => void  // Sessione 20
  markAuth: (url: string, state: AuthState, error?: string) => void // Sessione 20
  nip46Logs: Nip46LogEntry[]
  nip46AuthPending: boolean
  addEvent: (e: Omit<DebugEvent, 'phase'>) => void
  log: (text: string) => void
  logNip46: (level: 'info' | 'error', text: string) => void
  setNip46AuthPending: (v: boolean) => void
  clearNip46: () => void
  clear: () => void
}

export const useDebugStore = create<DebugStore>((set, get) => ({
  enabled: false,
  events: [],
  logs: [],
  nip46Logs: [],
  nip46AuthPending: false,
  eosePassed: false,
  authMethod: 'none',
  relays: [],

  toggle: () => set((s) => ({ enabled: !s.enabled })),

  markEose: () => {
    set({ eosePassed: true })
    get().log('EOSE ricevuto — fase live attiva')
  },

  // Sessione 20: registra avvio subscription — relay interrogati + metodo AUTH.
  markSubStart: (relayUrls, method) => {
    set({
      authMethod: method,
      relays: relayUrls.map((url) => ({ url, auth: 'idle' as AuthState }))
    })
    const label =
      method === 'privkey' ? 'chiave importata'
      : method === 'worker' ? 'worker (chiave locale)'
      : method === 'nip07' ? 'estensione NIP-07'
      : method === 'nip46' ? 'signer remoto NIP-46'
      : 'NESSUNO'
    get().log(`Subscription avviata — AUTH: ${label} — ${relayUrls.length} relay`)
  },

  // Sessione 20: aggiorna lo stato AUTH di un relay.
  markAuth: (url, state, error) => {
    set((s) => {
      const exists = s.relays.some((r) => r.url === url)
      const relays = exists
        ? s.relays.map((r) => (r.url === url ? { ...r, auth: state, error } : r))
        : [...s.relays, { url, auth: state, error }]
      return { relays }
    })
    const short = url.replace('wss://', '')
    if (state === 'requested') get().log(`AUTH richiesta da ${short}`)
    if (state === 'ok') get().log(`AUTH ok su ${short}`)
    if (state === 'failed') get().log(`AUTH FALLITA su ${short}: ${error ?? ''}`)
  },

  addEvent: (e) => {
    const phase: DebugEvent['phase'] = get().eosePassed ? 'live' : 'stored'
    set((s) => ({
      events: [
        { ...e, phase },
        ...s.events
      ].slice(0, 50)
    }))
    get().log(
      `kind:1059 [${phase}] id=${e.id.slice(0, 8)} ` +
      `\u0394created=${Math.round((e.receivedAt - e.createdAt) / 60)}min`
    )
  },

  log: (text) =>
    set((s) => ({
      logs: [{ ts: Math.floor(Date.now() / 1000), text }, ...s.logs].slice(0, 100)
    })),

  logNip46: (level, text) =>
    set((s) => ({
      nip46Logs: [
        { ts: Math.floor(Date.now() / 1000), level, text },
        ...s.nip46Logs,
      ].slice(0, 100)
    })),

  setNip46AuthPending: (v) => set({ nip46AuthPending: v }),

  clearNip46: () => set({ nip46Logs: [], nip46AuthPending: false }),

  clear: () =>
    set({ events: [], logs: [], eosePassed: false, relays: [], authMethod: 'none' }),
}))
