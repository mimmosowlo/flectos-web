import { useState, useEffect, useRef, useCallback } from 'react'
import { searchMessages } from '../../lib/db/database'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName } from '../../lib/displayName'
import { useGroupStore } from '../../store/groupStore'
import { Avatar } from '../ui/Avatar'
import { formatDistanceToNow } from 'date-fns'
import { it } from 'date-fns/locale'
import type { DecryptedMessage } from '../../types/nostr'
import { Icon } from '../ui/Icon'

interface Props {
  onSelectResult: (contactPubkey: string, messageId?: string) => void
  onSelectGroup?: (groupId: string) => void
  onClose: () => void
}

interface GroupedResult {
  key: string       // pubkey (DM) o groupId (gruppo)
  isGroup: boolean
  messages: DecryptedMessage[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function highlight(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text
  const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  const parts = text.split(regex)
  return parts.map((part, i) =>
    regex.test(part)
      ? <mark key={i} className="bg-yellow-200 text-yellow-900 rounded px-0.5">{part}</mark>
      : part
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

export function SearchPanel({ onSelectResult, onSelectGroup, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DecryptedMessage[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const profiles = useProfileStore((s) => s.profiles)
  const getNickname = useNicknameStore((s) => s.getNickname)
  const groups = useGroupStore((s) => s.groups)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([])
      setHasSearched(false)
      setIsSearching(false)
      return
    }
    setIsSearching(true)
    try {
      const found = await searchMessages(q)
      setResults(found)
      setHasSearched(true)
    } finally {
      setIsSearching(false)
    }
  }, [])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    setQuery(val)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => runSearch(val), 300)
  }

  const handleClear = () => {
    setQuery('')
    setResults([])
    setHasSearched(false)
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
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  const grouped = groupByConversation(results)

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
              placeholder="Cerca nei messaggi…"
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
                aria-label="Cancella ricerca"
              >
                <Icon name="close" className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={onClose}
            className="text-sm text-purple-600 dark:text-purple-400 hover:text-purple-800 dark:hover:text-purple-300 font-medium whitespace-nowrap shrink-0 px-1"
          >
            Annulla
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
            <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Cerca nei messaggi</p>
            <p className="text-xs text-gray-400 dark:text-gray-600 mt-1">
              Digita almeno un carattere per cercare tra i tuoi messaggi locali.
            </p>
          </div>
        )}

        {isSearching && (
          <div className="flex items-center justify-center py-10">
            <div className="w-5 h-5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {!isSearching && hasSearched && results.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 pb-8">
            <div className="w-14 h-14 rounded-2xl bg-gray-100 dark:bg-amoled-elevated text-gray-400 dark:text-gray-600 flex items-center justify-center mb-3">
              <Icon name="search" className="w-7 h-7" />
            </div>
            <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Nessun risultato</p>
            <p className="text-xs text-gray-400 dark:text-gray-600 mt-1">
              Nessun messaggio contiene &ldquo;<span className="font-medium">{query}</span>&rdquo;.
            </p>
          </div>
        )}

        {!isSearching && results.length > 0 && (
          <>
            <div className="px-4 py-2">
              <span className="text-xs text-gray-400 dark:text-gray-600 font-medium">
                {results.length} {results.length === 1 ? 'risultato' : 'risultati'} in {grouped.length} {grouped.length === 1 ? 'conversazione' : 'conversazioni'}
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
                      group?.picture ? (
                        <img src={group.picture} alt={displayName} className="w-7 h-7 rounded-full object-cover shrink-0" />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-purple-600 flex items-center justify-center shrink-0">
                          <span className="text-white text-xs font-bold">{displayName.charAt(0).toUpperCase()}</span>
                        </div>
                      )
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
                        <span className="ml-1.5 text-xs text-purple-400 font-normal">gruppo</span>
                      )}
                    </span>
                    <span className="ml-auto text-xs text-gray-400 dark:text-gray-400 bg-gray-100 dark:bg-amoled-muted rounded-full px-2 py-0.5 shrink-0">
                      {messages.length}
                    </span>
                  </button>

                  {messages.map(msg => (
                    <button
                      key={msg.id}
                      onClick={() => isGroup ? onSelectGroup?.(key) : onSelectResult(key, msg.id)}
                      className="w-full flex flex-col px-4 py-2.5 hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors border-l-2 border-transparent hover:border-purple-400 dark:hover:border-purple-600 text-left"
                    >
                      <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed line-clamp-2">
                        {highlight(msg.content, query)}
                      </p>
                      <p className="text-xs text-gray-400 dark:text-gray-600 mt-1">
                        {msg.isOwn ? 'Tu · ' : ''}
                        {formatDistanceToNow(new Date(msg.createdAt * 1000), {
                          addSuffix: true,
                          locale: it
                        })}
                      </p>
                    </button>
                  ))}
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
