import { useEffect } from 'react'
import { useChatStore } from '../../store/chatStore'
import { useProfileStore } from '../../store/profileStore'
import { nip19 } from 'nostr-tools'
import { formatDistanceToNow } from 'date-fns'
import { it } from 'date-fns/locale'
import { Avatar } from '../ui/Avatar'
import type { NostrClient } from '../../lib/nostr/client'

interface Props {
  onSelect: (pubkey: string) => void
  nostrClient: NostrClient | null
}

export function ConversationList({ onSelect, nostrClient }: Props) {
  const { conversations, activeConversation } = useChatStore()
  const { getProfile, setProfile, isStale } = useProfileStore()

  useEffect(() => {
    if (!nostrClient) return
    conversations.forEach(conv => {
      const pubkey = conv.contactPubkey
      if (!isStale(pubkey)) return
      nostrClient.fetchProfile(pubkey).then(event => {
        if (!event) return
        try {
          const meta = JSON.parse(event.content)
          setProfile({
            pubkey,
            name: meta.name,
            display_name: meta.display_name,
            picture: meta.picture,
            about: meta.about,
            nip05: meta.nip05,
            fetchedAt: Math.floor(Date.now() / 1000)
          })
        } catch {
          setProfile({ pubkey, fetchedAt: Math.floor(Date.now() / 1000) })
        }
      })
    })
  }, [conversations, nostrClient]) // eslint-disable-line

  if (conversations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12 text-gray-400">
        <div className="text-3xl mb-2">📭</div>
        <p className="text-sm">Nessuna conversazione ancora.</p>
        <p className="text-xs mt-1">Premi <strong>+</strong> per iniziare.</p>
      </div>
    )
  }

  return (
    <ul className="overflow-y-auto flex-1 min-h-0">
      {conversations.map((conv) => {
        const profile = getProfile(conv.contactPubkey)
        const displayName =
          profile?.display_name ||
          profile?.name ||
          nip19.npubEncode(conv.contactPubkey).slice(0, 12) + '…'
        const isActive = activeConversation === conv.contactPubkey
        const hasUnread = conv.unreadCount > 0
        const lastText = conv.lastMessage?.content ?? ''
        const lastTime = conv.lastMessage
          ? formatDistanceToNow(conv.lastMessage.createdAt * 1000, { addSuffix: true, locale: it })
          : ''

        return (
          <li key={conv.contactPubkey}>
            <button
              onClick={() => onSelect(conv.contactPubkey)}
              className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors border-b border-gray-50 dark:border-amoled-border ${
                isActive ? 'bg-purple-50 dark:bg-purple-950/30 border-l-2 border-l-purple-600' : ''
              }`}
            >
              <Avatar
                pubkey={conv.contactPubkey}
                picture={profile?.picture}
                name={profile?.display_name ?? profile?.name}
                size="md"
              />
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline">
                  <span className={`text-sm truncate ${hasUnread ? 'font-semibold text-gray-900 dark:text-gray-100' : 'font-medium text-gray-900 dark:text-gray-100'}`}>
                    {displayName}
                  </span>
                  <span className={`text-xs shrink-0 ml-2 ${hasUnread ? 'text-purple-600 dark:text-purple-400 font-medium' : 'text-gray-400'}`}>
                    {lastTime}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <p className={`text-xs truncate ${hasUnread ? 'text-gray-800 dark:text-gray-200 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                    {lastText || (conv.lastMessage?.mediaType ? `[${conv.lastMessage.mediaType}]` : '')}
                  </p>
                  {hasUnread && (
                    <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-purple-600 text-white text-[10px] font-bold flex items-center justify-center leading-none">
                      {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
