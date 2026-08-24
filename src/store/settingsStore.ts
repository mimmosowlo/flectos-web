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

// Retention degli allegati chat nel Drive (cartella /allegati): dopo N giorni dal
// messaggio l'allegato viene eliminato (dal Drive e, best-effort, da Blossom).
// 0 = "Mai" (nessuna scadenza). I file caricati direttamente nel Drive non scadono.
export const DEFAULT_ATTACHMENT_RETENTION_DAYS = 360

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  /**
   * Le notifiche push arrivano per TUTTE le identità su questo dispositivo, non solo
   * per quella attiva. Default false: legare lo stesso endpoint a più pubkey dice al
   * gateway che quelle identità sono la stessa persona.
   */
  pushAllAccounts: boolean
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
  // Sync cross-device dei soprannomi (nickname per-contatto) via NIP-78 kind:30078
  // cifrato verso sé (opt-in, default OFF). Stesso trade-off privacy: pubblica una
  // mappa CIFRATA pubkey→nome sui relay. Vedi lib/nostr/nip51Nicknames.
  syncNicknames: boolean
  // Cifratura at-rest dei dati locali (IndexedDB) anche con signer esterno NIP-07/46
  // (#12). Default ON (opt-out): la DB key casuale è cifrata verso sé via signer, il
  // che richiede un'op col signer all'avvio (possibile popup NIP-07 / round-trip
  // bunker NIP-46). Spegnere fa il downgrade dei dati in chiaro. Vedi lib/nostr/remoteDbKey.
  encryptAtRestRemote: boolean
  // Discovery relay per il fetch profili/relay-list (#11, opt-in, default OFF).
  // OFF: profili e liste relay (kind:0/10002/10050) si cercano SOLO sui relay noti
  // (aggregatori fissi). ON: si fa fan-out anche sui relay ANNUNCIATI dal target
  // (NIP-65) → migliore copertura, ma un pubkey ostile può mettere nel suo NIP-65
  // un relay che controlla e imparare il tuo IP quando apri la sua chat (zero-click).
  // La PUBBLICAZIONE dei DM verso i DM-relay noti del destinatario resta comunque.
  relayDiscovery: boolean
  // Giorni di conservazione degli allegati chat in /allegati. 0 = mai (persistito).
  attachmentRetentionDays: number
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
  setPushAllAccounts: (v: boolean) => void
  setUploadServer: (url: string) => void
  resetUploadServer: () => void
  setBlossomServer: (url: string) => void
  resetBlossomServer: () => void
  setInboxHost: (url: string) => void
  addDmRelayExtra: (url: string) => void
  removeDmRelayExtra: (url: string) => void
  setSyncBlocks: (v: boolean) => void
  setSyncContacts: (v: boolean) => void
  setSyncNicknames: (v: boolean) => void
  setEncryptAtRestRemote: (v: boolean) => void
  setRelayDiscovery: (v: boolean) => void
  setAttachmentRetentionDays: (days: number) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      pushAllAccounts: false,
      uploadServer: DEFAULT_UPLOAD_SERVER,
      blossomServer: DEFAULT_BLOSSOM_SERVER,
      inboxHost: DEFAULT_INBOX_HOST,
      dmRelayExtras: [],
      syncBlocks: false,
      syncContacts: false,
      syncNicknames: false,
      encryptAtRestRemote: true,
      relayDiscovery: false,
      attachmentRetentionDays: DEFAULT_ATTACHMENT_RETENTION_DAYS,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setPushAllAccounts: (pushAllAccounts) => set({ pushAllAccounts }),
      // Server configurabili: accetta solo lo scheme atteso (https per upload/blossom,
      // wss per l'inbox relay). Uno scheme diverso (http/javascript:/…) è no-op: il
      // valore precedente valido resta. Difesa contro downgrade/URL malevoli.
      setUploadServer: (uploadServer) => set(/^https:\/\//i.test(uploadServer) ? { uploadServer } : {}),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
      setBlossomServer: (blossomServer) => set(/^https:\/\//i.test(blossomServer) ? { blossomServer } : {}),
      resetBlossomServer: () => set({ blossomServer: DEFAULT_BLOSSOM_SERVER }),
      setInboxHost: (inboxHost) => set(/^wss:\/\//i.test(inboxHost) ? { inboxHost } : {}),
      addDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: [...new Set([...s.dmRelayExtras, url])] })),
      removeDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: s.dmRelayExtras.filter((u) => u !== url) })),
      setSyncBlocks: (syncBlocks) => set({ syncBlocks }),
      setSyncContacts: (syncContacts) => set({ syncContacts }),
      setSyncNicknames: (syncNicknames) => set({ syncNicknames }),
      setEncryptAtRestRemote: (encryptAtRestRemote) => set({ encryptAtRestRemote }),
      setRelayDiscovery: (relayDiscovery) => set({ relayDiscovery }),
      // Clamp: interi >= 0. 0 = mai; NaN/negativi ricadono sul default.
      setAttachmentRetentionDays: (days) =>
        set({ attachmentRetentionDays: Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_ATTACHMENT_RETENTION_DAYS }),
    }),
    { name: 'nostr-settings' }
  )
)
