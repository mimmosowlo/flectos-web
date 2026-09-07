// Quali impostazioni, COM'È CONFIGURATA ADESSO l'app, espongono qualcosa.
//
// È la fonte unica sia per la riga di postura in cima alle Impostazioni sia per
// la marcatura delle singole righe. Tenerle separate significherebbe che prima o
// poi la riga dice "3" mentre le righe marcate sono 2 — e in una schermata che
// esiste per rispondere a «sono esposto?», un conteggio che non torna è peggio
// del non averlo.
//
// Funzione PURA: prende uno snapshot dei valori, non importa nessuno store.
// Così è testabile e non c'è modo di dimenticare un caso.
//
// REGOLA per aggiungere una voce: deve essere una condizione REVERSIBILE
// dall'utente. Una cosa che espone e non si può cambiare non va qui — andrebbe
// solo a tenere il contatore perennemente rosso, e un allarme che non si spegne
// mai smette di essere letto.

export type PostureTab = 'privacy' | 'chiamate' | 'rete' | 'spazio'

/**
 * Ordine in cui le tab compaiono nella barra. Il riepilogo le elenca così e non
 * nell'ordine in cui capita di trovare le esposizioni: dire "in Privacy, Rete e
 * Chiamate" a chi ha davanti le linguette Privacy · Chiamate · Rete · Spazio lo
 * costringe a ricostruire la corrispondenza ogni volta.
 */
export const TAB_ORDER: readonly PostureTab[] = ['privacy', 'chiamate', 'rete', 'spazio']

export interface ExposureInput {
  // Privacy
  showExternalAvatars: boolean
  relayDiscovery: boolean
  showConversationPreview: boolean
  // Rete
  notificationsEnabled: boolean
  notificationPreview: boolean
  pushAllAccounts: boolean
  // Spazio
  uploadServer: string
  /** Origine dell'app: un upload server sullo stesso origin non è un terzo. */
  ownOrigin: string
  /**
   * Login con signer esterno (NIP-07/NIP-46). Solo lì la cifratura at-rest è
   * un'opzione: con la chiave locale è sempre attiva e non c'è niente da
   * segnalare.
   */
  remoteLogin: boolean
  encryptAtRestRemote: boolean
  /**
   * Cifratura at-rest ACCESA ma non sbloccata in questa sessione (signer in
   * timeout, relay muti): i dati locali stanno andando in chiaro mentre
   * l'impostazione dice il contrario. Stato di runtime, non un'impostazione.
   */
  atRestDegradato: boolean
  // Chiamate
  callsEnabled: boolean
  callsAllowFrom: 'contacts' | 'everyone'
  callsForceRelay: boolean
  callsRelayStrangers: boolean
  /**
   * Esiste un TURN utilizzabile? `null` = non ancora saputo.
   *
   * Senza, le due opzioni di relay non hanno alcun effetto: l'indirizzo esce
   * comunque. Ignorarlo qui significherebbe dire "sei protetto" proprio a chi ha
   * acceso un interruttore per non esserlo — la bugia peggiore dell'elenco,
   * perché arriva a chi si è preso la briga di configurarsi.
   */
  callsRelayAvailable: boolean | null
}

export interface Exposure {
  id: string
  tab: PostureTab
  /** Testo breve, mostrato nell'elenco della riga di postura. */
  label: string
}

/**
 * Un server di upload è "di terzi" se non è sotto il nostro dominio. Chi se lo
 * self-hosta carica comunque in chiaro, ma verso una macchina sua: è una scelta
 * diversa, e marcarla come un'esposizione verso estranei sarebbe falso.
 */
export function isThirdPartyUpload(uploadServer: string, ownOrigin: string): boolean {
  if (!uploadServer) return false
  try {
    return new URL(uploadServer).origin !== ownOrigin
  } catch {
    // URL non interpretabile: non si può affermare che sia di terzi.
    return false
  }
}

export function listExposures(s: ExposureInput): Exposure[] {
  const out: Exposure[] = []

  if (s.showExternalAvatars) {
    out.push({ id: 'avatar-esterni', tab: 'privacy', label: 'Avatar caricati da server esterni' })
  }
  if (s.relayDiscovery) {
    out.push({ id: 'relay-discovery', tab: 'privacy', label: 'Ricerca profili sui relay altrui' })
  }
  if (s.showConversationPreview) {
    out.push({ id: 'anteprima-elenco', tab: 'privacy', label: 'Anteprima dei messaggi in elenco' })
  }

  // Le due voci delle notifiche hanno senso solo a notifiche accese: da spente
  // non c'è nessuna notifica su cui comparire.
  if (s.notificationsEnabled && s.notificationPreview) {
    out.push({ id: 'notifica-testo', tab: 'rete', label: 'Testo del messaggio nella notifica' })
  }
  if (s.notificationsEnabled && s.pushAllAccounts) {
    out.push({ id: 'push-multi', tab: 'rete', label: 'Notifiche di tutte le identità' })
  }

  // Cifratura at-rest spenta: i messaggi restano in chiaro in IndexedDB, quindi
  // leggibili da chiunque abbia accesso al dispositivo. È l'unica esposizione
  // dell'elenco rivolta a chi ti sta accanto invece che alla rete, e mancava.
  if (s.remoteLogin && !s.encryptAtRestRemote) {
    out.push({ id: 'at-rest-spento', tab: 'privacy', label: 'Dati locali non cifrati su questo dispositivo' })
  } else if (s.remoteLogin && s.atRestDegradato) {
    // Caso peggiore del precedente, non un suo doppione: qui l'utente ha
    // ACCESO la cifratura e crede di essere protetto. Il degrado è silenzioso
    // (solo un console.warn) e dura tutta la sessione. Voce distinta perché
    // l'azione da fare è diversa: non "accendila", ma "riprova o rientra".
    out.push({ id: 'at-rest-degradato', tab: 'privacy', label: 'Cifratura locale attiva ma non sbloccata: dati in chiaro' })
  }

  if (isThirdPartyUpload(s.uploadServer, s.ownOrigin)) {
    out.push({ id: 'media-terzi', tab: 'spazio', label: 'Media pubblici su un server di terzi' })
  }

  if (s.callsEnabled) {
    if (s.callsAllowFrom === 'everyone') {
      out.push({ id: 'chiamate-chiunque', tab: 'chiamate', label: 'Chiunque può farti squillare' })
    }
    // L'indirizzo di rete resta scoperto se NESSUNA delle due protezioni è
    // attiva ("sempre relay" comprende gli sconosciuti) — oppure se sono attive
    // ma non c'è nessun relay che possa applicarle.
    //
    // `null` significa "non ancora saputo" e conta come disponibile: segnalare
    // un'esposizione su un'informazione che non abbiamo produrrebbe un allarme
    // che poi si spegne da solo, e un marcatore che lampeggia è un marcatore che
    // si impara a ignorare.
    const protetto =
      s.callsRelayAvailable !== false && (s.callsForceRelay || s.callsRelayStrangers)
    if (!protetto) {
      out.push({ id: 'chiamate-ip', tab: 'chiamate', label: 'Indirizzo di rete visibile a chi chiami' })
    }
  }

  return out
}

/** Testo della riga di postura. Vuoto = niente da segnalare. */
export function postureSummary(exposures: Exposure[]): string {
  if (exposures.length === 0) return ''
  const presenti = new Set(exposures.map((e) => e.tab))
  const tabs = TAB_ORDER.filter((t) => presenti.has(t))
  const nomi: Record<PostureTab, string> = {
    privacy: 'Privacy',
    chiamate: 'Chiamate',
    rete: 'Rete',
    spazio: 'Spazio',
  }
  const dove =
    tabs.length === 1
      ? `in ${nomi[tabs[0]]}`
      : `in ${tabs.slice(0, -1).map((t) => nomi[t]).join(', ')} e ${nomi[tabs[tabs.length - 1]]}`
  const quante = exposures.length === 1 ? '1 impostazione ti espone' : `${exposures.length} impostazioni ti espongono`
  return `${quante}, ${dove}.`
}
