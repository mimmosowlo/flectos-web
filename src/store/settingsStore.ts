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
  // ── Chiamate voce/video (NIP-AC) ───────────────────────────────────────────
  // Chiamate voce. DEFAULT OFF, ed è una scelta di privacy, non di prudenza:
  // finché è spento nessuno può far squillare il tuo device, e quindi nessuno
  // può usare una chiamata come sonda di presenza. Gli offer entranti vengono
  // ignorati senza nemmeno un reject — un reject confermerebbe che sei online.
  callsEnabled: boolean
  // Videochiamate. DEFAULT OFF e subordinato a callsEnabled. Spento: il pulsante
  // video non compare e una chiamata video in arrivo viene gestita come vocale
  // (la fotocamera non viene mai richiesta).
  videoCallsEnabled: boolean
  // Da chi si accettano le chiamate. 'contacts' di default: con le chiamate
  // accese, chiunque conosca la tua pubkey potrebbe altrimenti far squillare il
  // tuo dispositivo e capire dalla risposta se sei online — una sonda di
  // presenza gratuita. Non esiste un'opzione "nessuno": quella è già spegnere
  // callsEnabled, e due interruttori per lo stesso stato mentono all'utente.
  callsAllowFrom: 'contacts' | 'everyone'
  // Instrada via relay le chiamate verso chi NON è in rubrica, anche senza
  // "sempre relay". Difende dall'errore che non si può correggere: l'indirizzo
  // IP, una volta uscito, è uscito, e ricordarsi di accendere il toggle PRIMA di
  // chiamare uno sconosciuto non è un'aspettativa ragionevole.
  //
  // Spegnibile: chi preferisce la connessione diretta anche con gli sconosciuti
  // deve poterla scegliere. E se un relay non è disponibile (nessun piano, o
  // nessun TURN proprio) la chiamata parte comunque in diretta — questa opzione
  // non ha mai il potere di impedire una chiamata, solo di instradarla meglio.
  //
  // Implicata da callsForceRelay: "sempre" comprende gli sconosciuti, e lasciare
  // i due interruttori in stati incoerenti sarebbe solo un modo per confondere.
  callsRelayStrangers: boolean
  // Instrada SEMPRE il media attraverso il TURN (iceTransportPolicy: 'relay')
  // invece di tentare la connessione diretta. Non è un'opzione di comodo: è
  // l'unica difesa contro il leak dell'indirizzo IP verso il peer, perché un ICE
  // candidate contiene IP e porta e NIP-AC non prevede alcuna offuscazione.
  // Costo: latenza più alta e tutto il traffico passa dal TURN. Richiede un TURN
  // disponibile — senza, il toggle non ha effetto e la UI lo mostra disabilitato.
  callsForceRelay: boolean
  // TURN dell'utente (self-host o servizio terzo), che ha la precedenza su quello
  // di default. Vuoto = si usa il TURN di Flectos via /api/turn/credentials.
  // NOTA: queste credenziali stanno in localStorage come il resto dello store, in
  // chiaro. È lo stesso livello di protezione degli altri endpoint configurabili
  // (upload/blossom/inbox) e non dà accesso a dati dell'utente — solo a banda TURN.
  // Chi ha un requisito più stretto usi credenziali a scadenza breve sul proprio
  // coturn (`use-auth-secret`).
  turnUrl: string
  turnUsername: string
  turnCredential: string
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
  setCallsEnabled: (v: boolean) => void
  setVideoCallsEnabled: (v: boolean) => void
  setCallsAllowFrom: (v: 'contacts' | 'everyone') => void
  setCallsRelayStrangers: (v: boolean) => void
  setCallsForceRelay: (v: boolean) => void
  setTurnOverride: (url: string, username: string, credential: string) => void
  clearTurnOverride: () => void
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
      callsEnabled: false,
      videoCallsEnabled: false,
      callsAllowFrom: 'contacts',
      callsRelayStrangers: true,
      callsForceRelay: false,
      turnUrl: '',
      turnUsername: '',
      turnCredential: '',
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
      // Spegnere le chiamate spegne anche il video: lasciare `videoCallsEnabled`
      // acceso sotto un interruttore generale spento è uno stato che mente.
      setCallsEnabled: (callsEnabled) =>
        set(callsEnabled ? { callsEnabled } : { callsEnabled, videoCallsEnabled: false }),
      setVideoCallsEnabled: (videoCallsEnabled) => set({ videoCallsEnabled }),
      setCallsAllowFrom: (callsAllowFrom) => set({ callsAllowFrom }),
      setCallsRelayStrangers: (callsRelayStrangers) => set({ callsRelayStrangers }),
      // "Sempre relay" comprende per definizione gli sconosciuti: accendendolo si
      // accende anche l'altro, così i due interruttori non possono raccontare
      // cose diverse. Spegnendolo, la scelta sugli sconosciuti resta com'era.
      setCallsForceRelay: (callsForceRelay) =>
        set(callsForceRelay ? { callsForceRelay, callsRelayStrangers: true } : { callsForceRelay }),
      // Stessa difesa degli altri endpoint configurabili: accetta solo lo scheme
      // atteso. Un `turn:` scritto male (o un http://) sarebbe comunque ignorato
      // dal browser, ma qui lo si scarta prima, così l'utente vede che il valore
      // non è stato preso invece di scoprirlo a chiamata fallita.
      setTurnOverride: (url, username, credential) =>
        set(/^turns?:/i.test(url.trim()) ? { turnUrl: url.trim(), turnUsername: username, turnCredential: credential } : {}),
      clearTurnOverride: () => set({ turnUrl: '', turnUsername: '', turnCredential: '' }),
    }),
    { name: 'nostr-settings' }
  )
)
