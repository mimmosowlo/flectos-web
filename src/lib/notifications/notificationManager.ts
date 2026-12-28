// src/lib/notifications/notificationManager.ts
import { useNotificationStore } from '../../store/notificationStore'
import { useAuthStore } from '../../store/authStore'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { t } from '../../i18n'
import { NOTIFICATION_ICON, NOTIFICATION_BADGE } from './swPolicy'
import { getDesktopBridge, isDesktop } from '../desktop/bridge'

export type NotificationPayload = {
  senderPubkey: string
  displayName: string
  messagePreview: string
  conversationId: string
}

/**
 * Richiede il permesso notifiche se non già concesso.
 * Restituisce true se il permesso è granted.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (isDesktop()) return true
  if (!('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false

  const result = await Notification.requestPermission()
  return result === 'granted'
}

export function canNotify(): boolean {
  if (isDesktop()) return true
  // `typeof window` prima di tutto: senza, ogni chiamata da un contesto senza
  // DOM lancia invece di rispondere "no".
  return typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
}

// ── Come si mostra davvero una notifica ──────────────────────────────────────
//
// Chrome su Android non ha MAI supportato `new Notification()` dentro una
// pagina: lancia `TypeError: Illegal constructor` e rimanda a
// ServiceWorkerRegistration.showNotification(). Non è un permesso mancante - 
// canNotify() risponde "granted" e la costruzione fallisce lo stesso, quindi il
// controllo del permesso non protegge da questo.
//
// Costava caro: la chiamata partiva da dentro onEnded PRIMA del reset dello
// stato, quindi su Android una chiamata persa lasciava lo store bloccato sulla
// chiamata finita e senza riga nello storico. Un errore di notifica non deve
// mai poter fermare il codice che l'ha chiesta: da qui in poi queste funzioni
// non lanciano, qualunque cosa succeda.

async function registrazioneAttiva(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  // getRegistration() e NON ready: `ready` non si risolve mai finché un service
  // worker non viene registrato, e in sviluppo non c'è, l'attesa resterebbe
  // appesa per sempre invece di ripiegare sul costruttore.
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null)
  return reg?.active ? reg : null
}

/**
 * Notifiche create col COSTRUTTORE, per tag.
 *
 * `getNotifications()` elenca solo quelle mostrate dal service worker: una
 * creata dal costruttore è invisibile a quella chiamata, e senza tenerne il
 * riferimento non ci sarebbe più modo di chiuderla. Per lo squillo, che ha
 * `requireInteraction`, significherebbe una notifica "Chiamata in arrivo"
 * ferma sullo schermo per sempre.
 */
const dirette = new Map<string, Notification>()

/**
 * Aperture ancora in corso, PER TAG.
 *
 * Serve a chiudere davvero: mostrare e chiudere sono entrambe asincrone, e una
 * chiusura che parte prima che l'apertura sia completata non trova nulla da
 * chiudere. Succede sul serio, chi risponde al primo squillo fa scattare
 * `closeCallNotification()` a pochi millisecondi dalla `showNotification()`.
 *
 * Per tag e non una variabile sola: con una sola, la chiusura di una notifica
 * finisce ad aspettare l'apertura di un'ALTRA, un messaggio in arrivo che
 * ritarda la chiusura dello squillo, o viceversa. Aspettare la cosa sbagliata
 * è un modo silenzioso di non aspettare niente.
 */
const apertureInCorso = new Map<string, Promise<void>>()

/** Mostra una notifica dal canale che funziona su questa piattaforma. Non lancia. */
function mostra(title: string, options: NotificationOptions): void {
  const desktop = getDesktopBridge()
  if (desktop) {
    const data = options.data as { conversationId?: string } | undefined
    void desktop.notifications
      .show({
        title,
        body: options.body ?? '',
        tag: options.tag,
        conversationId: data?.conversationId,
        silent: options.silent ?? undefined,
        requireInteraction: options.requireInteraction,
        isCall: options.tag === CALL_TAG,
      })
      .catch(() => {})
    return
  }
  const apertura = (async () => {
    try {
      const reg = await registrazioneAttiva()
      if (reg) {
        await reg.showNotification(title, options)
        return
      }
      // Nessun service worker (sviluppo, o registrazione non ancora attiva): il
      // costruttore è l'unica strada, e su desktop funziona.
      const n = new Notification(title, options)
      if (options.tag) dirette.set(options.tag, n)
    } catch {
      // Notifica non mostrata. È un canale accessorio: la chiamata squilla, il
      // messaggio arriva, l'app continua.
    }
  })()
  if (options.tag) {
    apertureInCorso.set(options.tag, apertura)
    // Si toglie da sola a operazione conclusa: senza, la mappa crescerebbe di
    // una voce per ogni conversazione notificata.
    void apertura.finally(() => {
      if (apertureInCorso.get(options.tag!) === apertura) apertureInCorso.delete(options.tag!)
    })
  }
  void apertura
}

/** Chiude le notifiche con un certo tag, da qualunque canale siano state mostrate. */
function chiudiPerTag(tag: string): void {
  const desktop = getDesktopBridge()
  if (desktop) {
    void desktop.notifications.close(tag).catch(() => {})
    return
  }
  void (async () => {
    // Si aspetta l'apertura eventualmente in volo PER QUESTO tag, o non ci
    // sarebbe niente da trovare e la notifica resterebbe sullo schermo.
    await apertureInCorso.get(tag)
    try {
      const diretta = dirette.get(tag)
      if (diretta) {
        diretta.close()
        dirette.delete(tag)
      }
      const reg = await registrazioneAttiva()
      const aperte = await reg?.getNotifications({ tag })
      aperte?.forEach((n) => n.close())
    } catch {
      /* niente da chiudere */
    }
  })()
}

// Le notifiche mostrate dal service worker non hanno un `onclick`: il click lo
// riceve il SW, che ci rimanda qui la conversazione da aprire. Senza questo
// ponte, su Android toccare una notifica porterebbe in primo piano l'ultima
// schermata guardata invece della chat giusta.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; conversationId?: string } | undefined
    if (data?.type !== 'open-conversation' || !data.conversationId) return
    window.dispatchEvent(
      new CustomEvent('nostr:open-conversation', { detail: { conversationId: data.conversationId } }),
    )
  })
  // Il click può essere avvenuto quando qui non c'era nessuno ad ascoltare - 
  // app chiusa, o scheda appena riesumata. Il service worker se l'è tenuto da
  // parte: adesso che siamo pronti, glielo si chiede.
  void navigator.serviceWorker.ready
    .then((reg) => reg.active?.postMessage({ type: 'pending-conversation' }))
    .catch(() => undefined)
}

const desktopBridgeForNotif = getDesktopBridge()
if (desktopBridgeForNotif) {
  desktopBridgeForNotif.notifications.onOpenConversation((conversationId) => {
    if (!conversationId) return
    window.dispatchEvent(
      new CustomEvent('nostr:open-conversation', { detail: { conversationId } }),
    )
  })
}

/**
 * Mostra una notifica nativa per un nuovo messaggio NIP-17.
 * Va chiamata SOLO quando il documento non è in focus.
 * Il tag raggruppla le notifiche della stessa conversazione.
 */
export function showMessageNotification(payload: NotificationPayload): void {
  if (!canNotify()) return

  const { senderPubkey, displayName, messagePreview, conversationId } = payload
  const owner = useAuthStore.getState().publicKey
  if (owner && useConversationPrefsStore.getState().isMuted(owner, conversationId)) return

  // Fix SEC-9: rispetta la preferenza utente sulla visibilità del contenuto.
  // Se showPreview è false, mostra solo "Nuovo messaggio", il testo non appare
  // nella schermata di blocco, nel centro notifiche o nei log di sistema.
  const showPreview = useNotificationStore.getState().showPreview
  const body = showPreview
    ? (messagePreview.length > 80 ? messagePreview.slice(0, 77) + '…' : messagePreview)
    : t('notifications.newMessage')

  // Il TITOLO seguiva l'impostazione? No: `mostra(displayName, …)` passava il
  // nome del mittente sempre, anche con l'anteprima spenta. Ma il titolo sta
  // sulla schermata di blocco esattamente come il corpo, e la copia
  // dell'impostazione promette «La notifica dice solo "Nuovo messaggio"».
  // Nascondere il testo e lasciare in chiaro CON CHI stai parlando manca il
  // punto: su Nostr il grafo sociale è il metadato che conta. E `showPreview`
  // e' false di default, quindi era il comportamento normale.
  const title = showPreview ? displayName : 'Flectos'

  // renotify: true → vibra/suona anche se il tag esiste già
  // Supportato dai browser moderni ma non nel tipo NotificationOptions di TS 5.x
  // → variabile intermedia con tipo esteso per evitare TS2353
  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_BADGE,
    tag: `nostr-dm-${conversationId}`,
    renotify: true,
    silent: false,
    // `data` viaggia con la notifica anche quando la mostra il service worker:
    // è così che il click sa quale conversazione aprire, senza un `onclick`
    // che sul SW non esiste.
    data: { conversationId, senderPubkey },
  }
  mostra(title, options)
}

/** Tag unico: una sola notifica di chiamata alla volta, e richiudibile. */
const CALL_TAG = 'flectos-call'


/**
 * Notifica di chiamata in arrivo.
 *
 * Non è un di più rispetto alla suoneria: con la tab in secondo piano, che è la
 * situazione normale, il modale si apre in una scheda che l'utente non sta
 * guardando, e l'AudioContext può essere sospeso dalle policy autoplay. Questa
 * notifica è l'unico canale che funziona comunque.
 *
 * `requireInteraction` la tiene sullo schermo finché l'utente non decide, invece
 * di farla sparire dopo pochi secondi come una notifica di messaggio.
 *
 * Nessuna anteprima da nascondere qui: il nome del chiamante È l'informazione.
 * Chi non vuole vederlo sulla schermata di blocco spegne le chiamate.
 */
export function showIncomingCallNotification(displayName: string, video: boolean): void {
  if (!canNotify()) return
  // NIENTE closeCallNotification() qui: il tag garantisce già una sola notifica
  // di chiamata: il sistema sostituisce la precedente. Chiudere prima apriva
  // invece una corsa contro noi stessi, la chiusura, asincrona, poteva
  // arrivare DOPO la nuova showNotification e spegnere proprio lo squillo
  // appena mostrato.
  const options: NotificationOptions & { renotify?: boolean } = {
    body: video ? t('notifications.incomingVideoCall') : t('notifications.incomingCall'),
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_BADGE,
    tag: CALL_TAG,
    renotify: true,
    requireInteraction: true,
    silent: false,
  }
  mostra(displayName, options)
}

/**
 * Chiude la notifica dello squillo. Va chiamata appena la chiamata è accettata,
 * rifiutata o conclusa: una notifica "chiamata in arrivo" con
 * requireInteraction resta sullo schermo per sempre se nessuno la toglie.
 */
export function closeCallNotification(): void {
  chiudiPerTag(CALL_TAG)
}

/** Notifica di chiamata persa. Tag diverso: non deve sostituire lo squillo. */
export function showMissedCallNotification(displayName: string, conversationId: string): void {
  if (!canNotify()) return
  const owner = useAuthStore.getState().publicKey
  if (owner && useConversationPrefsStore.getState().isMuted(owner, conversationId)) return
  const showPreview = useNotificationStore.getState().showPreview
  const title = showPreview ? displayName : 'Flectos'
  mostra(title, {
    body: t('notifications.missedCall'),
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_BADGE,
    tag: `flectos-missed-${conversationId}`,
    data: { conversationId },
  })
}

/**
 * Abbrevia una pubkey hex per usarla come display name fallback.
 */
export function shortPubkey(pubkey: string): string {
  if (pubkey.length > 12) {
    return pubkey.slice(0, 6) + '…' + pubkey.slice(-4)
  }
  return pubkey
}
