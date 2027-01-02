import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { getBackendOrigin } from '../lib/desktop/bridge'

export const DEFAULT_UPLOAD_SERVER = 'https://nostr.build/api/v2/upload/files'
// Server Blossom per i MEDIA CIFRATI (E2EE) E il backup: di default il Blossom di
// FLECTOS (stesso origin, path /blossom), così i blob restano sulla nostra infra
// e i media guidano l'upsell della quota. Cambiabile in Impostazioni (no lock-in).
// Gli utenti esistenti con un valore già salvato lo mantengono finché non resettano.
export const DEFAULT_BLOSSOM_SERVER = getBackendOrigin() + '/blossom'

// Host del relay inbox (Fase 4). Indirizzamento per-pubkey: <host>/<pubkey>.
// Cambiabile in Impostazioni (self-host). Vuoto = inbox non usato.
//
// Isolamento staging (P2): con `npm run build:staging` (vite --mode staging) il
// flag di compilazione `__FLECTOS_STAGING__` è true e il default è VUOTO.
// I binding D1/R2 separati non fermano il browser: senza questo, un client
// servito da staging contatta l'inbox di PRODUZIONE (wss://inbox.flectos.com)
// in percorsi come la cancellazione account. In produzione il default resta
// identico. Il flag non è un file .env: `.env.*` è ignorato da Git e un checkout
// pulito avrebbe prodotto una build staging col default di produzione.
declare const __FLECTOS_STAGING__: boolean
export const PRODUCTION_INBOX_HOST = 'wss://inbox.flectos.com'
export const IS_STAGING_BUILD = __FLECTOS_STAGING__

/** Default dell'inbox: vuoto in staging, host di produzione altrove. */
export function defaultInboxHost(staging: boolean): string {
  return staging ? '' : PRODUCTION_INBOX_HOST
}

/**
 * Un host inbox è accettabile? In staging rifiuta gli host di produzione, così
 * né il default né un valore impostato a mano possono puntare a flectos.com.
 */
export function inboxHostAmmesso(url: string, staging: boolean): boolean {
  if (!/^wss:\/\//i.test(url)) return false
  if (!staging) return true
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host !== 'flectos.com' && !host.endsWith('.flectos.com')
  } catch {
    return false
  }
}

// Ternaria diretta sul flag (non la funzione): in `--mode staging` il
// minificatore la riduce a `inboxHost:""`, forma verificabile nel bundle dal
// preflight. Il test `settingsStaging` controlla che le due forme concordino.
export const DEFAULT_INBOX_HOST = IS_STAGING_BUILD ? '' : PRODUCTION_INBOX_HOST

/**
 * Merge usato dalla reidratazione di zustand persist.
 *
 * Perché non basta `setInboxHost`: persist ricostruisce lo stato leggendo
 * `localStorage` e applica il valore salvato direttamente, senza passare dai
 * setter. In staging un `inboxHost` salvato (da una build precedente o inserito
 * a mano) ripristinerebbe l'inbox di produzione scavalcando la guardia.
 * Qui il valore reidratato viene filtrato con la stessa regola.
 */
export function creaMerge(staging: boolean) {
  return <S extends { inboxHost: string; blossomServer?: string }>(persisted: unknown, corrente: S): S => {
    const salvato = (persisted ?? {}) as Partial<S>
    const unito = { ...corrente, ...salvato }
    const v = salvato.inboxHost
    // Solo staging riscrive: in produzione ogni wss valido resta com'era.
    // Stringa vuota = "inbox non usata", scelta legittima: non la tocchiamo.
    if (staging && typeof v === 'string' && v !== '' && !inboxHostAmmesso(v, true)) {
      unito.inboxHost = '' as S['inboxHost']
    }
    // Difesa contro un valore stale/non-https salvato sotto schema app:// su desktop.
    if (typeof salvato.blossomServer === 'string' && /^app:\/\//i.test(salvato.blossomServer)) {
      unito.blossomServer = DEFAULT_BLOSSOM_SERVER as S['blossomServer']
    }
    return unito
  }
}

// Retention degli allegati chat nel Drive (cartella /allegati): dopo N giorni dal
// messaggio l'allegato viene eliminato (dal Drive e, best-effort, da Blossom).
// 0 = "Mai" (nessuna scadenza). I file caricati direttamente nel Drive non scadono.
export const DEFAULT_ATTACHMENT_RETENTION_DAYS = 360

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  chatBackgroundPattern: boolean
  /**
   * Le notifiche push arrivano per TUTTE le identità su questo dispositivo, non solo
   * per quella attiva. Default false: legare lo stesso endpoint a più pubkey dice al
   * gateway che quelle identità sono la stessa persona.
   */
  pushAllAccounts: boolean
  uploadServer: string
  blossomServer: string
  blossomFallbackServers: string[]
  blossomAutoMirror: boolean
  inboxHost: string
  // Relay extra da includere SEMPRE nel proprio kind:10050 (DM relay list), oltre
  // ai relay principali. Ci mettiamo l'inbox relay quando è attivo, così i publish
  // standard del 10050 non lo "clobberano". Persistito.
  dmRelayExtras: string[]
  // L'utente ha spento l'inbox DI PROPOSITO, per pubkey.
  //
  // Separato da `dmRelayExtras` perché risponde a un'altra domanda: quello dice
  // dov'è l'inbox adesso, questo dice che l'utente non la vuole. Senza la
  // distinzione, spegnerla non serviva a niente, `reconcileInboxMembership`
  // la rimetteva dentro a ogni avvio vedendo l'entitlement attivo. Un
  // entitlement attivo dice che l'utente PUÒ usare l'inbox, non che la VUOLE.
  //
  // Per pubkey e NON globale: `dmRelayExtras` è globale, e lo era per sbaglio
  //, ci restavano gli inbox di altre identità, che finivano nel kind:10050
  // collegandole fra loro (vedi il commento in inbox.ts). Qui non si ripete.
  inboxOptOut: Record<string, boolean>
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
  // Compressione opzionale delle foto prima della cifratura E2EE (default OFF:
  // chi vuole inviare le foto a qualità originale non viene toccato).
  compressPhotos: boolean
  // ── Chiamate voce/video (NIP-AC) ───────────────────────────────────────────
  // Chiamate voce. DEFAULT OFF, ed è una scelta di privacy, non di prudenza:
  // finché è spento nessuno può far squillare il tuo device, e quindi nessuno
  // può usare una chiamata come sonda di presenza. Gli offer entranti vengono
  // ignorati senza nemmeno un reject, un reject confermerebbe che sei online.
  callsEnabled: boolean
  // Videochiamate. DEFAULT OFF e subordinato a callsEnabled. Spento: il pulsante
  // video non compare e una chiamata video in arrivo viene gestita come vocale
  // (la fotocamera non viene mai richiesta).
  videoCallsEnabled: boolean
  // Da chi si accettano le chiamate. 'contacts' di default: con le chiamate
  // accese, chiunque conosca la tua pubkey potrebbe altrimenti far squillare il
  // tuo dispositivo e capire dalla risposta se sei online, una sonda di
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
  // nessun TURN proprio) la chiamata parte comunque in diretta, questa opzione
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
  // disponibile, senza, il toggle non ha effetto e la UI lo mostra disabilitato.
  callsForceRelay: boolean
  // Il TURN dell'utente (url/username/credential) NON sta più qui: è una
  // credenziale, e questo store persiste in chiaro. Vive in turnOverrideStore,
  // cifrato at-rest (F-51). Qui restano solo le impostazioni non-segrete.
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
  setChatBackgroundPattern: (v: boolean) => void
  setPushAllAccounts: (v: boolean) => void
  setUploadServer: (url: string) => void
  resetUploadServer: () => void
  setBlossomServer: (url: string) => void
  resetBlossomServer: () => void
  addBlossomFallbackServer: (url: string) => void
  removeBlossomFallbackServer: (url: string) => void
  setBlossomAutoMirror: (v: boolean) => void
  setInboxHost: (url: string) => void
  addDmRelayExtra: (url: string) => void
  removeDmRelayExtra: (url: string) => void
  // Da chiamare SOLO da un'azione esplicita dell'utente: mai dalle
  // riconciliazioni automatiche, che è il motivo per cui questo campo esiste.
  setInboxOptOut: (pubkey: string, optOut: boolean) => void
  clearInboxOptOut: (pubkey: string) => void
  setSyncBlocks: (v: boolean) => void
  setSyncContacts: (v: boolean) => void
  setSyncNicknames: (v: boolean) => void
  setEncryptAtRestRemote: (v: boolean) => void
  setRelayDiscovery: (v: boolean) => void
  setAttachmentRetentionDays: (days: number) => void
  setCompressPhotos: (v: boolean) => void
  setCallsEnabled: (v: boolean) => void
  setVideoCallsEnabled: (v: boolean) => void
  setCallsAllowFrom: (v: 'contacts' | 'everyone') => void
  setCallsRelayStrangers: (v: boolean) => void
  setCallsForceRelay: (v: boolean) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      chatBackgroundPattern: true,
      pushAllAccounts: false,
      uploadServer: DEFAULT_UPLOAD_SERVER,
      blossomServer: DEFAULT_BLOSSOM_SERVER,
      blossomFallbackServers: [],
      blossomAutoMirror: false,
      inboxHost: DEFAULT_INBOX_HOST,
      dmRelayExtras: [],
      inboxOptOut: {},
      syncBlocks: false,
      syncContacts: false,
      syncNicknames: false,
      encryptAtRestRemote: true,
      relayDiscovery: false,
      attachmentRetentionDays: DEFAULT_ATTACHMENT_RETENTION_DAYS,
      compressPhotos: true,
      callsEnabled: false,
      videoCallsEnabled: false,
      callsAllowFrom: 'contacts',
      callsRelayStrangers: true,
      callsForceRelay: false,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setChatBackgroundPattern: (chatBackgroundPattern) => set({ chatBackgroundPattern }),
      setPushAllAccounts: (pushAllAccounts) => set({ pushAllAccounts }),
      // Server configurabili: accetta solo lo scheme atteso (https per upload/blossom,
      // wss per l'inbox relay). Uno scheme diverso (http/javascript:/…) è no-op: il
      // valore precedente valido resta. Difesa contro downgrade/URL malevoli.
      setUploadServer: (uploadServer) => set(/^https:\/\//i.test(uploadServer) ? { uploadServer } : {}),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
      setBlossomServer: (blossomServer) => set(/^https:\/\//i.test(blossomServer) ? { blossomServer } : {}),
      resetBlossomServer: () => set({ blossomServer: DEFAULT_BLOSSOM_SERVER }),
      addBlossomFallbackServer: (url) => set((s) => {
        const clean = url.trim().replace(/\/+$/, '')
        if (!/^https:\/\//i.test(clean)) return s
        return { blossomFallbackServers: [...new Set([...s.blossomFallbackServers, clean])].slice(0, 6) }
      }),
      removeBlossomFallbackServer: (url) => set((s) => ({
        blossomFallbackServers: s.blossomFallbackServers.filter((u) => u !== url),
      })),
      setBlossomAutoMirror: (blossomAutoMirror) => set({ blossomAutoMirror }),
      setInboxHost: (inboxHost) => set(inboxHostAmmesso(inboxHost, IS_STAGING_BUILD) ? { inboxHost } : {}),
      addDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: [...new Set([...s.dmRelayExtras, url])] })),
      removeDmRelayExtra: (url) => set((s) => ({ dmRelayExtras: s.dmRelayExtras.filter((u) => u !== url) })),
      setInboxOptOut: (pubkey, optOut) =>
        set((s) => ({ inboxOptOut: { ...s.inboxOptOut, [pubkey]: optOut } })),
      clearInboxOptOut: (pubkey) =>
        set((s) => {
          if (!(pubkey in s.inboxOptOut)) return s
          const next = { ...s.inboxOptOut }
          delete next[pubkey]
          return { inboxOptOut: next }
        }),
      setSyncBlocks: (syncBlocks) => set({ syncBlocks }),
      setSyncContacts: (syncContacts) => set({ syncContacts }),
      setSyncNicknames: (syncNicknames) => set({ syncNicknames }),
      setEncryptAtRestRemote: (encryptAtRestRemote) => set({ encryptAtRestRemote }),
      setRelayDiscovery: (relayDiscovery) => set({ relayDiscovery }),
      // Clamp: interi >= 0. 0 = mai; NaN/negativi ricadono sul default.
      setAttachmentRetentionDays: (days) =>
        set({ attachmentRetentionDays: Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_ATTACHMENT_RETENTION_DAYS }),
      setCompressPhotos: (compressPhotos) => set({ compressPhotos }),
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
    }),
    {
      name: 'nostr-settings',
      // Filtra l'inbox reidratata: senza, un valore salvato scavalca il setter.
      merge: creaMerge(IS_STAGING_BUILD),
    }
  )
)
