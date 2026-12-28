import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/Icon'
import { searchMessages } from '../../lib/db/database'
import type { DecryptedMessage } from '../../types/nostr'
import { useTranslation } from '../../i18n'

interface Props {
  conversationId: string
  onJumpToMessage: (messageId: string) => void
  onQueryChange?: (query: string) => void
  onClose: () => void
}

/**
 * Barra compatta di ricerca dentro la singola chat (DM o gruppo).
 * Cerca su tutta la cronologia locale della conversazione (inclusi i messaggi
 * fuori dalla finestra caricata) e salta direttamente ai risultati evidenziandoli.
 */
export function ChatSearchBar({ conversationId, onJumpToMessage, onQueryChange, onClose }: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<DecryptedMessage[]>([])
  const [index, setIndex] = useState(0)
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const jumpRef = useRef(onJumpToMessage)
  jumpRef.current = onJumpToMessage
  const queryChangeRef = useRef(onQueryChange)
  queryChangeRef.current = onQueryChange

  useEffect(() => {
    queryChangeRef.current?.(query.trim())
  }, [query])

  useEffect(() => {
    return () => { queryChangeRef.current?.('') }
  }, [])

  useEffect(() => {
    inputRef.current?.focus()
  }, [conversationId])

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setMatches([])
      setIndex(0)
      setSearching(false)
      return
    }
    const ac = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      searchMessages(trimmed, { conversationId, signal: ac.signal, limit: 100 })
        .then((res) => {
          if (ac.signal.aborted) return
          setMatches(res)
          setIndex(0)
          setSearching(false)
          if (res.length > 0) jumpRef.current(res[0].id)
        })
        .catch(() => {
          if (!ac.signal.aborted) setSearching(false)
        })
    }, 180)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [query, conversationId])

  const step = (delta: number) => {
    if (matches.length === 0) return
    const next = (index + delta + matches.length) % matches.length
    setIndex(next)
    jumpRef.current(matches[next].id)
  }

  return (
    <div
      className="shrink-0 flex items-center gap-1.5 px-3 py-2 border-b border-gray-100 dark:border-amoled-border bg-white/95 dark:bg-amoled-surface/95"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <Icon name="search" className="w-4 h-4 shrink-0 text-gray-400" />
      <input
        ref={inputRef}
        data-chat-search-input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          }
        }}
        placeholder={t('chat.searchInChatPlaceholder')}
        className="flex-1 min-w-0 bg-transparent text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
      />
      {query.trim().length > 0 && (
        <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums shrink-0 px-1">
          {searching ? '…' : matches.length > 0 ? `${index + 1}/${matches.length}` : '0'}
        </span>
      )}
      <button
        type="button"
        onClick={() => step(1)}
        disabled={matches.length < 2}
        title={t('chat.searchPrev')}
        aria-label={t('chat.searchPrev')}
        className="w-8 h-8 touch:w-10 touch:h-10 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated disabled:opacity-35 transition-colors"
      >
        <Icon name="chevronDown" className="w-4 h-4 rotate-180" />
      </button>
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={matches.length < 2}
        title={t('chat.searchNext')}
        aria-label={t('chat.searchNext')}
        className="w-8 h-8 touch:w-10 touch:h-10 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated disabled:opacity-35 transition-colors"
      >
        <Icon name="chevronDown" className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onClose}
        title={t('chat.action.close')}
        aria-label={t('chat.action.close')}
        className="w-8 h-8 touch:w-10 touch:h-10 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
      >
        <Icon name="close" className="w-4 h-4" />
      </button>
    </div>
  )
}
