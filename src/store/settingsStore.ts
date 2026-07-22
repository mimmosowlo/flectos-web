import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const DEFAULT_UPLOAD_SERVER = 'https://nostr.build/api/v2/upload/files'
// Server Blossom per i MEDIA CIFRATI (E2EE) E il backup: di default il Blossom di
// FLECTOS (stesso origin, path /blossom) — così i blob restano sulla nostra infra
// e i media guidano l'upsell della quota. Cambiabile in Impostazioni (no lock-in).
// Gli utenti esistenti con un valore già salvato lo mantengono finché non resettano.
export const DEFAULT_BLOSSOM_SERVER =
  (typeof window !== 'undefined' ? window.location.origin : 'https://flectos.com') + '/blossom'

// Host del relay inbox (Fase 4). Indirizzamento per-pubkey: <host>/<pubkey>.
// Cambiabile in Impostazioni (self-host). Vuoto = inbox non usato.
export const DEFAULT_INBOX_HOST = 'wss://inbox.flectos.com'

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  uploadServer: string
  blossomServer: string
  inboxHost: string
  // Relay extra da includere SEMPRE nel proprio kind:10050 (DM relay list), oltre
  // ai relay principali. Ci mettiamo l'inbox relay quando è attivo, così i publish
  // standard del 10050 non lo "clobberano". Persistito.
  dmRelayExtras: string[]
  // Sync cross-device della block list via NIP-51 kind:10000 cifrato (opt-in,
  // default OFF): con postura privacy stretta, molti utenti non vogliono nemmeno
  // una lista cifrata dei bloccati sui relay. Vedi lib/nostr/nip51Mute.
  syncBlocks: boolean
  // Sync cross-device della rubrica via NIP-51 kind:30000 cifrato (opt-in, default
  // OFF): stesso trade-off privacy di syncBlocks. Vedi lib/nostr/nip51Contacts.
  syncContacts: boolean
  // Cifratura at-rest dei dati locali (IndexedDB) anche con signer esterno NIP-07/46
  // (#12). Default ON (opt-out): la DB key casuale è cifrata verso sé via signer, il
  // che richiede un'op col signer all'avvio (possibile popup NIP-07 / round-trip
  // bunker NIP-46). Spegnere fa il downgrade dei dati in chiaro. Vedi lib/nostr/remoteDbKey.
  encryptAtRestRemote: boolean
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
  setUploadServer: (url: string) => void
  resetUploadServer: () => void
  setBlossomServer: (url: string) => void
  resetBlossomServer: () => void
  setInboxHost: (url: string) => void
  addDmRelayExtra: (url: string) => void
  removeDmRelayExtra: (url: string) => void
  setSyncBlocks: (v: boolean) => void
  setSyncContacts: (v: boolean) => void
  setEncryptAtRestRemote: (v: boolean) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      uploadServer: DEFAULT_UPLOAD_SERVER,
      blossomServer: DEFAULT_BLOSSOM_SERVER,
      inboxHost: DEFAULT_INBOX_HOST,
      dmRelayExtras: [],
      syncBlocks: false,
      syncContacts: false,
      encryptAtRestRemote: true,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setUploadServer: (uploadServer) => set({ uploadServer }),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
      setBlossomServer: (blossomServer) => set({ blossomServer }),
      resetBlossomServer: () => set({ blossomServer: DEFAULT_BLOSSOM_SERVER }),
      setInboxHost: (inboxHost) => set({ inboxHost }),
      addDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: [...new Set([...s.dmRelayExtras, url])] })),
      removeDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: s.dmRelayExtras.filter((u) => u !== url) })),
      setSyncBlocks: (syncBlocks) => set({ syncBlocks }),
      setSyncContacts: (syncContacts) => set({ syncContacts }),
      setEncryptAtRestRemote: (encryptAtRestRemote) => set({ encryptAtRestRemote }),
    }),
    { name: 'nostr-settings' }
  )
)
