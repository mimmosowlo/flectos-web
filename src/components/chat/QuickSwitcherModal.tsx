import { useEffect, useMemo, useRef, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/Avatar'
import { SavedMessagesAvatar } from '../ui/SavedMessagesAvatar'
import { GroupAvatar } from '../ui/GroupAvatar'
import { useAuthStore } from '../../store/authStore'
import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { useContactsStore } from '../../store/contactsStore'
import { useBlockStore } from '../../store/blockStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { partitionConversations } from '../../lib/chat/messageRequests'
import { resolveDisplayName } from '../../lib/displayName'
import { useTranslation } from '../../i18n'

export interface QuickSwitcherItem {
  id: string
  kind: 'dm' | 'group'
  title: string
  subtitle?: string
  npub?: string
  isPinned?: boolean
  hasUnread?: boolean
  isSelf?: boolean
  lastActivityAt: number
}

/** Filtra e ordina gli elementi del salto rapido: prefix match, poi fissati, poi recenza. */
export function filterQuickSwitcherItems(
  items: readonly QuickSwitcherItem[],
  query: string,
  limit = 20,
): QuickSwitcherItem[] {
  const q = query.trim().toLowerCase()
  const ranked = q
    ? items.filter((item) =>
        item.title.toLowerCase().includes(q) ||
        Boolean(item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
        Boolean(item.npub && item.npub.toLowerCase().includes(q)),
      )
    : [...items]

  ranked.sort((a, b) => {
    if (q) {
      const aPrefix = a.title.toLowerCase().startsWith(q)
      const bPrefix = b.title.toLowerCase().startsWith(q)
      if (aPrefix !== bPrefix) return aPrefix ? -1 : 1
    }
    const aPin = Boolean(a.isPinned)
    const bPin = Boolean(b.isPinned)
    if (aPin !== bPin) return aPin ? -1 : 1
    if (!q) {
      const aUnread = Boolean(a.hasUnread)
      const bUnread = Boolean(b.hasUnread)
      if (aUnread !== bUnread) return aUnread ? -1 : 1
    }
    return b.lastActivityAt - a.lastActivityAt
  })

  return ranked.slice(0, limit)
}

interface Props {
  onClose: () => void
  onSelectChat: (pubkey: string) => void
  onSelectGroup: (groupId: string) => void
}

function safeNpub(pubkey: string): string | undefined {
  try {
    return /^[0-9a-f]{64}$/i.test(pubkey) ? nip19.npubEncode(pubkey) : undefined
  } catch {
    return undefined
  }
}

export function QuickSwitcherModal({ onClose, onSelectChat, onSelectGroup }: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const conversations = useChatStore((s) => s.conversations)
  const groups = useGroupStore((s) => s.groups)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const profiles = useProfileStore((s) => s.profiles)
  const nicknames = useNicknameStore((s) => s.nicknames)
  const pinnedByOwner = useConversationPrefsStore((s) => s.pinned)
  const manualUnreadByOwner = useConversationPrefsStore((s) => s.manualUnread)

  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const savedContactsSet = useMemo(
    () => new Set(publicKey ? contactsByOwner[publicKey] ?? [] : []),
    [publicKey, contactsByOwner],
  )
  const blockedSet = useMemo(
    () => new Set(publicKey ? blockedByOwner[publicKey] ?? [] : []),
    [publicKey, blockedByOwner],
  )
  const pinnedSet = useMemo(
    () => new Set(publicKey ? pinnedByOwner[publicKey] ?? [] : []),
    [publicKey, pinnedByOwner],
  )
  const manualUnreadSet = useMemo(
    () => new Set(publicKey ? manualUnreadByOwner?.[publicKey] ?? [] : []),
    [publicKey, manualUnreadByOwner],
  )

  const savedTitle = t('chat.savedMessages.title')
  const groupBadge = t('chat.quickSwitcher.groupBadge')
  const contactBadge = t('chat.quickSwitcher.contactBadge')

  const allItems = useMemo<QuickSwitcherItem[]>(() => {
    const out: QuickSwitcherItem[] = []
    const seenDms = new Set<string>()
    const visibleConvs = conversations.filter((c) => !blockedSet.has(c.contactPubkey))
    const { accepted } = partitionConversations(visibleConvs, {
      myPubkey: publicKey || null,
      savedContacts: savedContactsSet,
      nicknames,
    })

    for (const conv of accepted) {
      seenDms.add(conv.contactPubkey)
      const isSelf = Boolean(publicKey && conv.contactPubkey === publicKey)
      const profile = profiles[conv.contactPubkey]
      const title = isSelf
        ? savedTitle
        : resolveDisplayName(nicknames[conv.contactPubkey], profile, conv.contactPubkey)
      out.push({
        id: conv.contactPubkey,
        kind: 'dm',
        title,
        subtitle: !isSelf && profile?.nip05 ? profile.nip05.replace(/^_@/, '') : undefined,
        npub: safeNpub(conv.contactPubkey),
        isPinned: pinnedSet.has(conv.contactPubkey),
        hasUnread: conv.unreadCount > 0 || manualUnreadSet.has(conv.contactPubkey),
        isSelf,
        lastActivityAt: Math.max(conv.lastMessage?.createdAt ?? 0, conv.lastCall?.startedAt ?? 0),
      })
    }

    for (const g of groups) {
      if (g.removed || g.unconfirmed) continue
      out.push({
        id: g.groupId,
        kind: 'group',
        title: g.name,
        subtitle: groupBadge,
        isPinned: pinnedSet.has(g.groupId),
        hasUnread: g.unreadCount > 0 || manualUnreadSet.has(g.groupId),
        lastActivityAt: g.lastMessageAt,
      })
    }

    for (const pk of savedContactsSet) {
      if (seenDms.has(pk) || blockedSet.has(pk)) continue
      const profile = profiles[pk]
      out.push({
        id: pk,
        kind: 'dm',
        title: resolveDisplayName(nicknames[pk], profile, pk),
        subtitle: profile?.nip05 ? profile.nip05.replace(/^_@/, '') : contactBadge,
        npub: safeNpub(pk),
        isPinned: pinnedSet.has(pk),
        hasUnread: manualUnreadSet.has(pk),
        lastActivityAt: 0,
      })
    }

    return out
  }, [
    conversations,
    groups,
    savedContactsSet,
    blockedSet,
    pinnedSet,
    manualUnreadSet,
    publicKey,
    profiles,
    nicknames,
    savedTitle,
    groupBadge,
    contactBadge,
  ])

  const results = useMemo(
    () => filterQuickSwitcherItems(allItems, query),
    [allItems, query],
  )

  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  const openItem = (item: QuickSwitcherItem) => {
    if (item.kind === 'group') onSelectGroup(item.id)
    else onSelectChat(item.id)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx((i) => (i + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx((i) => (i - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = results[selectedIdx] ?? results[0]
      if (target) openItem(target)
    }
  }

  return (
    <Modal
      onClose={onClose}
      title={t('chat.quickSwitcher.title')}
      maxWidth="max-w-md"
      footer={
        <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
          {t('chat.quickSwitcher.hint')}
        </p>
      }
    >
      <div className="flex flex-col">
        <div className="p-3 border-b border-gray-100 dark:border-amoled-border">
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-600 pointer-events-none">
              <Icon name="search" className="w-4 h-4" />
            </span>
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('chat.quickSwitcher.placeholder')}
              className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-gray-50 dark:bg-amoled-elevated border border-obsidian-line dark:border-amoled-border text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-[border-color,box-shadow] duration-150"
            />
          </div>
        </div>
        <div className="max-h-72 overflow-y-auto py-1">
          {results.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
              {t('chat.quickSwitcher.empty')}
            </p>
          ) : (
            <ul>
              {results.map((item, idx) => {
                const active = idx === selectedIdx
                const group = item.kind === 'group' ? groups.find((g) => g.groupId === item.id) : undefined
                const profile = item.kind === 'dm' ? profiles[item.id] : undefined
                return (
                  <li key={`${item.kind}:${item.id}`}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => openItem(item)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                        active
                          ? 'bg-obsidian-tint dark:bg-purple-500/15 border-l-2 border-l-primary dark:border-l-purple-400'
                          : 'hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                      }`}
                    >
                      {item.kind === 'group' ? (
                        <GroupAvatar name={item.title} picture={group?.picture} size="sm" />
                      ) : item.isSelf ? (
                        <SavedMessagesAvatar size="sm" />
                      ) : (
                        <Avatar
                          pubkey={item.id}
                          picture={profile?.picture}
                          name={profile?.display_name ?? profile?.name}
                          size="sm"
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {item.title}
                        </p>
                        {item.subtitle && (
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                            {item.subtitle}
                          </p>
                        )}
                      </div>
                      {item.hasUnread && (
                        <span className="motion-pop-in w-2.5 h-2.5 rounded-full bg-purple-600 shrink-0" aria-label={t('chat.filter.unread')} />
                      )}
                      {item.isPinned && (
                        <span className="text-primary dark:text-purple-400 shrink-0" title={t('chat.conv.pinned')}>
                          <Icon name="pin" className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
