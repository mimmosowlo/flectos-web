import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const DEFAULT_UPLOAD_SERVER = 'https://nostr.build/api/v2/upload/files'
// Server Blossom per i MEDIA CIFRATI (E2EE) E il backup: di default il Blossom di
// FLECTOS (stesso origin, path /blossom) — così i blob restano sulla nostra infra
// e i media guidano l'upsell della quota. Cambiabile in Impostazioni (no lock-in).
// Gli utenti esistenti con un valore già salvato lo mantengono finché non resettano.
export const DEFAULT_BLOSSOM_SERVER =
  (typeof window !== 'undefined' ? window.location.origin : 'https://flectos.com') + '/blossom'

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  uploadServer: string
  blossomServer: string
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
      syncBlocks: false,
      syncContacts: false,
      encryptAtRestRemote: true,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setUploadServer: (uploadServer) => set({ uploadServer }),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
      setBlossomServer: (blossomServer) => set({ blossomServer }),
      resetBlossomServer: () => set({ blossomServer: DEFAULT_BLOSSOM_SERVER }),
      setSyncBlocks: (syncBlocks) => set({ syncBlocks }),
      setSyncContacts: (syncContacts) => set({ syncContacts }),
      setEncryptAtRestRemote: (encryptAtRestRemote) => set({ encryptAtRestRemote }),
    }),
    { name: 'nostr-settings' }
  )
)
