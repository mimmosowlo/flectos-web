// src/lib/notifications/notificationManager.ts
import { useNotificationStore } from '../../store/notificationStore'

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
  if (!('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false

  const result = await Notification.requestPermission()
  return result === 'granted'
}

export function canNotify(): boolean {
  return 'Notification' in window && Notification.permission === 'granted'
}

/**
 * Mostra una notifica nativa per un nuovo messaggio NIP-17.
 * Va chiamata SOLO quando il documento non è in focus.
 * Il tag raggruppla le notifiche della stessa conversazione.
 */
export function showMessageNotification(payload: NotificationPayload): void {
  if (!canNotify()) return

  const { senderPubkey, displayName, messagePreview, conversationId } = payload

  // Fix SEC-9: rispetta la preferenza utente sulla visibilità del contenuto.
  // Se showPreview è false, mostra solo "Nuovo messaggio" — il testo non appare
  // nella schermata di blocco, nel centro notifiche o nei log di sistema.
  const showPreview = useNotificationStore.getState().showPreview
  const body = showPreview
    ? (messagePreview.length > 80 ? messagePreview.slice(0, 77) + '…' : messagePreview)
    : 'Nuovo messaggio'

  // renotify: true → vibra/suona anche se il tag esiste già
  // Supportato dai browser moderni ma non nel tipo NotificationOptions di TS 5.x
  // → variabile intermedia con tipo esteso per evitare TS2353
  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `nostr-dm-${conversationId}`,
    renotify: true,
    silent: false,
    data: { conversationId, senderPubkey },
  }
  const notification = new Notification(displayName, options)

  // Click: porta in focus la finestra e naviga alla conversazione
  notification.onclick = () => {
    window.focus()
    notification.close()
    // Emette un evento custom che ChatLayout ascolta
    window.dispatchEvent(
      new CustomEvent('nostr:open-conversation', {
        detail: { conversationId },
      })
    )
  }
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
