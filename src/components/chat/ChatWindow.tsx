import { useEffect, useRef, useState } from 'react'
import { useChatStore } from '../../store/chatStore'
import { useAuthStore } from '../../store/authStore'
import { nip19 } from 'nostr-tools'
import { MessageBubble } from './MessageBubble'
import { MessageInput } from './MessageInput'
import { getMessagesByConversation, saveMessage } from '../../lib/db/database'
import { createGiftWrapsAny } from '../../lib/nostr/nip17'
import { useProfile } from '../../hooks/useProfile'
import { Avatar } from '../ui/Avatar'
import type { NostrClient } from '../../lib/nostr/client'
import type { DecryptedMessage } from '../../types/nostr'

interface Props {
  contactPubkey: string
  nostrClient: NostrClient | null
  onBack?: () => void
}

export function ChatWindow({ contactPubkey, nostrClient, onBack }: Props) {
  const { publicKey, privateKey, loginMethod } = useAuthStore()
  const { messages, addMessage, upsertConversation } = useChatStore()
  const [loading, setLoading] = useState(true)
  const [sendError, setSendError] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const profile = useProfile(contactPubkey, nostrClient)

  const convMessages = messages[contactPubkey] ?? []
  const npub = nip19.npubEncode(contactPubkey)
  const displayName =
    profile?.display_name ||
    profile?.name ||
    contactPubkey.slice(0, 8) + '…' + contactPubkey.slice(-4)

  useEffect(() => {
    if ((messages[contactPubkey]?.length ?? 0) > 0) {
      setLoading(false)
      return
    }
    setLoading(true)
    getMessagesByConversation(contactPubkey).then(msgs => {
      msgs.forEach(m => addMessage(m))
      setLoading(false)
    })
  }, [contactPubkey]) // eslint-disable-line

  // FIX S32 BUG SCROLL — due effect separati:
  // 1) Quando il caricamento finisce → scroll istantaneo all'ultimo messaggio
  //    (behavior: 'instant' perché l'utente sta aprendo la chat, non serve animazione)
  // 2) Quando arriva un nuovo messaggio live → scroll smooth (UX WhatsApp-style)
  useEffect(() => {
    if (loading) return
    bottomRef.current?.scrollIntoView({ behavior: 'instant' })
  }, [loading])

  useEffect(() => {
    if (loading) return
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [convMessages.length]) // eslint-disable-line

  const persistAndDispatch = async (msg: DecryptedMessage) => {
    await saveMessage(msg)
    addMessage(msg)
    upsertConversation(msg)
  }

  const handleSend = async (text: string) => {
    if ((!privateKey && loginMethod !== 'nip07') || !nostrClient || !publicKey) return
    setSendError(null)
    try {
      const { toRecipient, toSelf } = await createGiftWrapsAny(text, privateKey, publicKey, contactPubkey, loginMethod)
      await Promise.all([
        nostrClient.publish(toRecipient),
        nostrClient.publish(toSelf)
      ])
      await persistAndDispatch({
        id: toSelf.id,           // FIX S23 BUG-21: usa toSelf.id — è l'evento che torna dalla subscription
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: text,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true
      })
    } catch (e) {
      setSendError('Invio fallito. Controlla la connessione e riprova.')
      console.error('Invio fallito:', e)
    }
  }

  const handleSendMedia = async (
    mediaUrl: string,
    mediaType: 'image' | 'audio' | 'video' | 'file'
  ) => {
    if ((!privateKey && loginMethod !== 'nip07') || !nostrClient || !publicKey) return
    setSendError(null)
    try {
      const { toRecipient, toSelf } = await createGiftWrapsAny(mediaUrl, privateKey, publicKey, contactPubkey, loginMethod)
      await Promise.all([
        nostrClient.publish(toRecipient),
        nostrClient.publish(toSelf)
      ])
      await persistAndDispatch({
        id: toSelf.id,           // FIX S23 BUG-21: stessa correzione per i media
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: '',
        mediaUrl,
        mediaType,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true
      })
    } catch (e) {
      setSendError('Invio media fallito. Controlla la connessione e riprova.')
      console.error('Invio media fallito:', e)
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0">

      {/* Header */}
      <div className="px-4 py-3 border-b border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface flex items-center gap-3 shrink-0">
        {onBack && (
          <button
            onClick={onBack}
            className="md:hidden w-8 h-8 rounded-lg text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors shrink-0"
            aria-label="Torna alla lista"
          >
            ←
          </button>
        )}
        <Avatar
          pubkey={contactPubkey}
          picture={profile?.picture}
          name={profile?.display_name ?? profile?.name}
          size="md"
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">{displayName}</p>
          <p className="text-xs text-gray-400 dark:text-gray-600 truncate font-mono">{npub.slice(0, 20)}…</p>
        </div>
      </div>

      {/* Messaggi — min-h-0 è critico: senza, flex-1 non si restringe mai su Android */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-2 bg-gray-50 dark:bg-amoled-bg">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-gray-400 dark:text-gray-600">
            <div className="w-8 h-8 border-2 border-purple-300 dark:border-purple-800 border-t-purple-600 dark:border-t-purple-400 rounded-full animate-spin" />
            <p className="text-sm">Caricamento messaggi…</p>
          </div>
        ) : convMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-gray-400 dark:text-gray-600">
            <p className="text-2xl">💬</p>
            <p className="text-sm text-center">Nessun messaggio ancora.<br />Inizia la conversazione!</p>
          </div>
        ) : (
          convMessages.map(msg => (
            <MessageBubble key={msg.id} message={msg} />
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {sendError && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/50 border-t border-red-100 dark:border-red-900/50 shrink-0">
          <p className="text-xs text-red-500 dark:text-red-400">{sendError}</p>
        </div>
      )}

      <MessageInput
        onSend={handleSend}
        onSendMedia={handleSendMedia}
        disabled={!privateKey && loginMethod !== 'nip07'}
      />
    </div>
  )
}
