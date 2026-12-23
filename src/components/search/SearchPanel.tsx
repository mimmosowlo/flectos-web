import { useState, useEffect, useRef, useMemo } from 'react'
import { debouncedSearch, emptySearch } from '../../lib/chat/debouncedSearch'
import { searchMessages } from '../../lib/db/database'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName } from '../../lib/displayName'
import { useGroupStore } from '../../store/groupStore'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { Avatar } from '../ui/Avatar'
import { formatDistanceToNow } from 'date-fns'
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import type { DecryptedMessage } from '../../types/nostr'
import { Icon } from '../ui/Icon'
import { GroupAvatar } from '../ui/GroupAvatar'
import { useTranslation } from '../../i18n'

interface Props {
  onSelectResult: (contactPubkey: string, messageId?: string) => void
  onSelectGroup?: (groupId: string, messageId?:string) => void
  onClose: () => void
}

interface GroupedResult {
  key: string       // pubkey (DM) o groupId (gruppo)
  isGroup: boolean
  messages: DecryptedMessage[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function highlightSearchText(text: string, query: string): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  const regex = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  // split con gruppo di cattura mette sempre i match agli indici dispari:
  // evitare regex.test() con flag /g che avanza lastIndex e salta i match alterni.
  const parts = text.split(regex)
  return parts.map((part, i) =>
    i % 2 === 1
      ? <mark key={i} className="bg-yellow-200 text-yellow-900 dark:bg-yellow-300 dark:text-yellow-950 rounded px-0.5">{part}</mark>
      : part
  )
}

export function searchHitText(
  msg: Pick<DecryptedMessage, 'content' | 'mediaName'>,
  query: string,
): string {
  const q = query.trim().toLowerCase()
  if (q && msg.content.toLowerCase().includes(q)) return msg.content
  if (q && msg.mediaName && msg.mediaName.toLowerCase().includes(q)) return msg.mediaName
  return msg.content || msg.mediaName || ''
}

export function filterVisibleSearchResults(
  messages: DecryptedMessage[],
  blockedPubkeys: readonly string[],
  activeGroupIds: ReadonlySet<string>,
): DecryptedMessage[] {
  return messages.filter((m) =>
    UUID_RE.test(m.conversationId)
      ? activeGroupIds.has(m.conversationId)
      : !blockedPubkeys.includes(m.conversationId),
  )
}

function groupByConversation(messages: DecryptedMessage[]): GroupedResult[] {
  const map = new Map<string, DecryptedMessage[]>()
  for (const msg of messages) {
    const key = msg.conversationId
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(msg)
  }
  return Array.from(map.entries()).map(([key, messages]) => ({
    key,
    isGroup: UUID_RE.test(key),
    messages
  }))
}

export function SearchPanel(props: Props) {
  const owner = useAuthStore(s => s.publicKey)
  return <IdentitySearchPanel key={owner ?? ''} {...props} />
}

function IdentitySearchPanel({ onSelectResult, onSelectGroup, onClose }: Props) {
  const { t, locale } = useTranslation()
  const dataLocale = locale === 'it' ? dataIt : dataEn
  const [query, setQuery] = useState('')
  const [{ results, isSearching, hasSearched, hasMore, failed }, setSearch] = useState(emptySearch<DecryptedMessage>)
  const runner = useMemo(() => debouncedSearch<DecryptedMessage>(
    (text, signal, limit) => searchMessages(text, { signal, limit }), setSearch,
  ), [])
  const inputRef = useRef<HTMLInputElement>(null)
  const profiles = useProfileStore((s) => s.profiles)
  const getNickname = useNicknameStore((s) => s.getNickname)
  const groups = useGroupStore((s) => s.groups)
  const owner = useAuthStore((s) => s.publicKey)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const blocked = owner ? (blockedByOwner[owner] ?? []) : []

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    setQuery(val)
    runner.update(val)
  }

  const handleClear = () => {
    setQuery('')
    runner.update('')
    inputRef.current?.focus()
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  useEffect(() => {
    return () => {
      runner.dispose()
    }
  }, [runner])

  const activeGroupIds = useMemo(() => new Set(groups.map((g) => g.groupId)), [groups])
  const visibleResults = filterVisibleSearchResults(results, blocked, activeGroupIds)
  const grouped = groupByConversation(visibleResults)

  const getDmDisplayName = (pubkey: string) =>
    resolveDisplayName(getNickname(pubkey), profiles[pubkey], pubkey)

  const getGroupDisplayName = (groupId: string) => {
    const g = groups.find(gr => gr.groupId === groupId)
    return g?.name ?? groupId.slice(0, 8) + '…'
  }

  return (
    <div className="flex flex-col h-full bg-white dark:bg-amoled-surface">

      {/* Header ricerca */}
      <div className="px-3 py-3 border-b border-gray-100 dark:border-amoled-border">
        <div className="flex items-center gap-2">
          <div className="flex-1 relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
              <Icon name="search" className="w-4 h-4" />
            </span>
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={handleChange}
              placeholder={t('search.placeholder')}
              className="
                w-full pl-9 pr-8 py-2 text-base rounded-xl
                bg-gray-100 dark:bg-amoled-elevated
                border border-transparent dark:border-amoled-border
                text-gray-900 dark:text-gray-100
                placeholder:text-gray-400 dark:placeholder:text-gray-600
                focus:outline-none focus:border-purple-400 dark:focus:border-purple-600
                focus:bg-white dark:focus:bg-amoled-elevated
                transition-colors
              "
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            {query && (
              <button
                onClick={handleClear}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-400 w-4 h-4 flex items-center justify-center"
                aria-label={t('chat.search.clear')}
              >
                <Icon name="close" className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={onClose}
            className="text-sm text-purple-600 dark:text-purple-400 hover:text-purple-800 dark:hover:text-purple-300 font-medium whitespace-nowrap shrink-0 px-1"
          >
            {t('search.cancel')}
          </button>
        </div>
      </div>

      {/* Risultati */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-x-none">

        {!query && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 pb-8">
            <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center mb-3">
              <Icon name="search" className="w-7 h-7" />
            </div>
            <p className="text-sm font-medium text-gray-600 dark:text-gray-400">{t('chat.search.inMessages')}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('search.hint')}
            </p>
          </div>
        )}

        {isSearching && (
          <div className="flex items-center justify-center py-10">
            <div className="w-5 h-5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {failed && <p role="alert" className="p-4 text-sm text-red-600">{t('search.error')}</p>}

        {!isSearching && hasSearched && !failed && visibleResults.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 pb-8">
            <div className="w-14 h-14 rounded-2xl bg-gray-100 dark:bg-amoled-elevated text-gray-400 dark:text-gray-600 flex items-center justify-center mb-3">
              <Icon name="search" className="w-7 h-7" />
            </div>
            <p className="text-sm font-medium text-gray-600 dark:text-gray-400">{t('search.noResults')}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('search.noMatch', { query })}
            </p>
          </div>
        )}

        {!isSearching && visibleResults.length > 0 && (
          <>
            <div className="px-4 py-2">
              <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">
                {t('search.count', {
                  results: t('search.results', { count: visibleResults.length }),
                  conversations: t('search.conversations', { count: grouped.length }),
                })}
              </span>
            </div>

            {grouped.map(({ key, isGroup, messages }) => {
              const displayName = isGroup ? getGroupDisplayName(key) : getDmDisplayName(key)
              const profile = isGroup ? undefined : profiles[key]
              const group = isGroup ? groups.find(g => g.groupId === key) : undefined

              return (
                <div key={key} className="mb-1">
                  <button
                    onClick={() => isGroup ? onSelectGroup?.(key) : onSelectResult(key)}
                    className="w-full flex items-center gap-3 px-4 py-2 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors group"
                  >
                    {isGroup ? (
                      <GroupAvatar name={displayName} picture={group?.picture} size="sm" />
                    ) : (
                      <Avatar
                        pubkey={key}
                        picture={profile?.picture}
                        name={profile?.name || profile?.display_name}
                        size="sm"
                      />
                    )}
                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-300 group-hover:text-purple-700 dark:group-hover:text-purple-400 transition-colors truncate">
                      {displayName}
                      {isGroup && (
                        <span className="ml-1.5 text-xs text-purple-600 dark:text-purple-400 font-normal">{t('search.groupBadge')}</span>
                      )}
                    </span>
                    <span className="ml-auto text-xs text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-amoled-muted rounded-full px-2 py-0.5 shrink-0">
                      {messages.length}
                    </span>
                  </button>

                  {messages.map(msg => (
                    <button
                      key={msg.id}
                      onClick={() => isGroup ? onSelectGroup?.(key,msg.id) : onSelectResult(key, msg.id)}
                      className="w-full flex flex-col px-4 py-2.5 hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors border-l-2 border-transparent hover:border-purple-400 dark:hover:border-purple-600 text-left"
                    >
                      <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed line-clamp-2">
                        {highlightSearchText(searchHitText(msg, query), query)}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        {msg.isOwn ? `${t('search.ownPrefix')} ` : ''}
                        {Number.isFinite(msg.createdAt) ? formatDistanceToNow(new Date(msg.createdAt * 1000), {
                          addSuffix: true,
                          locale: dataLocale
                        }) : t('search.unknownDate')}
                      </p>
                    </button>
                  ))}
                </div>
              )
            })}
            {hasMore && <button onClick={() => runner.update(query, results.length + 200, 0)}
              className="w-full px-4 py-3 text-sm text-purple-600">
              {t('search.more')}
            </button>}
          </>
        )}
      </div>
    </div>
  )
}
