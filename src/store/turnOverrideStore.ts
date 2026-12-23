import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { identityScopedPersist, activePersistenceOwner } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'
import { useSettingsStore } from './settingsStore'

// TURN dell'utente (self-host o servizio terzo), che ha la precedenza su
// quello di Flectos. Fino all'audit del 07/09 (F-51) questi tre valori vivevano
// in `nostr-settings`, cioè in localStorage IN CHIARO: chiunque legga il
// localStorage di un E2EE messenger non deve portarsi via una credenziale,
// nemmeno una che compra solo banda TURN. Ora stanno nello store cifrato
// at-rest, come contatti, bloccati e nicknames.
//
// Le credenziali emesse da Flectos restano memory-only (iceServers.ts): qui
// c'è solo l'eventuale override configurato a mano dall'utente.
interface TurnOverrideStore {
  url: string
  username: string
  credential: string
  setOverride: (url: string, username: string, credential: string) => void
  clear: () => void
}

export const useTurnOverrideStore = create<TurnOverrideStore>()(
  persist(
    (set) => ({
      url: '',
      username: '',
      credential: '',
      // Stessa difesa degli altri endpoint configurabili: solo turn:/turns:.
      // Un valore scritto male è scartato qui, non a chiamata fallita.
      setOverride: (url, username, credential) =>
        set(/^turns?:/i.test(url.trim()) ? { url: url.trim(), username, credential } : {}),
      clear: () => set({ url: '', username: '', credential: '' }),
    }),
    { name: 'flectos-turn-override', ...identityScopedPersist<TurnOverrideStore>(
      'flectos-turn-override', () => ({ url: '', username: '', credential: '' })) }
  )
)

registerRehydrate(() => {
  const owner = activePersistenceOwner()
  void Promise.resolve(useTurnOverrideStore.persist.rehydrate()).then(() => {
    if (owner !== activePersistenceOwner()) return
    // Migrazione F-51: chi aveva un TURN proprio configurato quando viveva in
    // nostr-settings se lo ritrova qui, CIFRATO, e il plaintext muore. Va fatta
    // DOPO la disponibilità della DB key, non nell'onRehydrateStorage di
    // settingsStore: quello scatta al boot, prima della chiave, e setItem senza
    // chiave scrive in chiaro, cioè esattamente il problema che F-51 chiude.
    // (Scoperto nella auto-verifica del 2026-09-12: la prima versione migrava
    // pre-key e reintroduceva il plaintext. Non rifarlo.)
    type SettingsState = ReturnType<typeof useSettingsStore.getState>
    const legacy = useSettingsStore.getState() as SettingsState & {
      turnUrl?: string; turnUsername?: string; turnCredential?: string
    }
    if (legacy.turnUrl && !useTurnOverrideStore.getState().url) {
      useTurnOverrideStore.getState().setOverride(
        legacy.turnUrl, legacy.turnUsername ?? '', legacy.turnCredential ?? '')
    }
    if (legacy.turnUrl !== undefined || legacy.turnUsername !== undefined || legacy.turnCredential !== undefined) {
      // Toglie i campi fantasma dallo stato: al prossimo persist di
      // nostr-settings non vengono più riscritti su disco.
      useSettingsStore.setState({
        turnUrl: undefined, turnUsername: undefined, turnCredential: undefined,
      } as never)
    }
  })
})
