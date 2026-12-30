import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useChatStore } from '../../store/chatStore'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { useContactsStore } from '../../store/contactsStore'
import { pushMuteList } from '../../lib/nostr/nip51Mute'
import { partitionConversations } from '../../lib/chat/messageRequests'
import { resolveDisplayName } from '../../lib/displayName'
import { useGroupStore } from '../../store/groupStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useListLayoutStore, type SectionId } from '../../store/listLayoutStore'
import { useConversationPrefsStore, sortWithPinned } from '../../store/conversationPrefsStore'
import { deleteCallsByConversation, deleteMessagesByConversation, searchMessages } from '../../lib/db/database'
import { recordConversationCallsCleared } from '../../lib/calls/callHistorySync'
import { conversationActivityAt, shouldShowCallPreview } from '../../lib/calls/callConversations'
import { formatCallLabel, isIncomingMissedCall } from '../../lib/calls/callLabels'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import { nip19 } from 'nostr-tools'
import { formatDistanceToNow } from 'date-fns'
// Le due lingue di date-fns, scelte a runtime. Prima c'era solo `it`, quindi la
// data relativa della lista («5 minuti fa») restava italiana anche con
// l'interfaccia in inglese: un difetto che nessun test sul testo poteva vedere.
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import { Avatar } from '../ui/Avatar'
import { SavedMessagesAvatar } from '../ui/SavedMessagesAvatar'
import { BackupRestoreBanner } from './BackupRestoreBanner'
import { Icon } from '../ui/Icon'
import { getCachedDecryptedMediaUrl } from '../../lib/media/mediaCrypto'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'
import { debouncedSearch, emptySearch } from '../../lib/chat/debouncedSearch'
import { readAllDrafts, subscribeDrafts } from '../../lib/chat/drafts'
import { registerRehydrate } from '../../lib/crypto/dbKeyEvents'
import { searchHitText } from '../search/SearchPanel'

// Etichetta leggibile del tipo di media nell'anteprima (invece di "[image]").
// Chiavi e non testo: la traduzione si risolve al render, dove `t()` esiste. La
// chiave del tipo (`image`, `video`…) resta l'identificatore del protocollo.
const MEDIA_LABEL_KEY: Record<string, TranslationKey> = {
  image: 'chat.media.image',
  video: 'chat.media.video',
  audio: 'chat.media.audio',
  file: 'chat.attachment',
}

/** Tratto in evidenza dentro una frase tradotta: si marca `[[così]]`. */
function Forte({ children }: { children: ReactNode }) {
  return <span className="font-medium">{children}</span>
}
import type { NostrClient } from '../../lib/nostr/client'
import type { PendingGroupInvite, DecryptedMessage } from '../../types/nostr'
import { GroupAvatar } from '../ui/GroupAvatar'

// conversationId dei gruppi = UUID; dei DM = pubkey hex (64). Distingue i due tipi
// nei risultati della ricerca per contenuto (sezione "Nei messaggi").
const HIT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Snippet compatto attorno al match, con la parte trovata evidenziata.
function highlightSnippet(text: string, query: string) {
  const q = query.trim()
  const idx = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (idx < 0) return text
  const start = Math.max(0, idx - 20)
  const pre = (start > 0 ? '…' : '') + text.slice(start, idx)
  const match = text.slice(idx, idx + q.length)
  const post = text.slice(idx + q.length)
  return (
    <>
      {pre}
      <mark className="bg-yellow-200 text-yellow-900 dark:bg-yellow-300 dark:text-yellow-950 rounded px-0.5">{match}</mark>
      {post}
    </>
  )
}

interface Props {
  onSelect: (pubkey: string, messageId?: string) => void
  onSelectGroup?: (groupId: string, messageId?: string) => void
  nostrClient: NostrClient | null
  onNewChat?: () => void
  onAcceptGroupInvite?: (invite: PendingGroupInvite) => void
  onDeclineGroupInvite?: (invite: PendingGroupInvite) => void
}

interface CtxMenu {
  x: number
  y: number
  id: string
  isGroup: boolean
}

export function ConversationList(props: Props) {
  const owner = useAuthStore(s => s.publicKey)
  return <IdentityConversationList key={owner ?? ''} {...props} />
}

function IdentityConversationList({ onSelect, onSelectGroup, nostrClient, onNewChat, onAcceptGroupInvite, onDeclineGroupInvite }: Props) {
  const { t, locale } = useTranslation()
  const dataLocale = locale === 'it' ? dataIt : dataEn
  const { conversations, activeConversation, deleteConversation } = useChatStore()
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  // NB: selezionare la mappa stabile e derivare l'array in render. Un selettore che
  // ritorna `?? []` crea un nuovo riferimento a ogni chiamata → loop infinito di
  // render con useSyncExternalStore (React #185).
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const blocked = publicKey ? blockedByOwner[publicKey] ?? [] : []
  const { groups, activeGroup, pendingGroupInvites, markGroupRead } = useGroupStore()
  const markConversationRead = useChatStore((s) => s.markConversationRead)
  const { getProfile, isStale } = useProfileStore()
  const { getNickname } = useNicknameStore()
  const nicknames = useNicknameStore((s) => s.nicknames)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const savedContactsSet = useMemo(
    () => new Set(publicKey ? contactsByOwner[publicKey] ?? [] : []),
    [publicKey, contactsByOwner],
  )
  const { showConversationPreview } = useSettingsStore()
  const { collapsed, order, toggleCollapsed, moveSection } = useListLayoutStore()
  const pinnedByOwner = useConversationPrefsStore((s) => s.pinned)
  const mutedByOwner = useConversationPrefsStore((s) => s.muted)
  const manualUnreadByOwner = useConversationPrefsStore((s) => s.manualUnread)
  const archivedByOwner = useConversationPrefsStore((s) => s.archived)
  const togglePin = useConversationPrefsStore((s) => s.togglePin)
  const toggleMute = useConversationPrefsStore((s) => s.toggleMute)
  const setManualUnread = useConversationPrefsStore((s) => s.setManualUnread)
  const toggleArchive = useConversationPrefsStore((s) => s.toggleArchive)
  const setArchived = useConversationPrefsStore((s) => s.setArchived)
  const pinnedSet = useMemo(
    () => new Set(publicKey ? pinnedByOwner[publicKey] ?? [] : []),
    [publicKey, pinnedByOwner],
  )
  const mutedSet = useMemo(
    () => new Set(publicKey ? mutedByOwner[publicKey] ?? [] : []),
    [publicKey, mutedByOwner],
  )
  const manualUnreadSet = useMemo(
    () => new Set(publicKey ? manualUnreadByOwner?.[publicKey] ?? [] : []),
    [publicKey, manualUnreadByOwner],
  )
  const archivedSet = useMemo(
    () => new Set(publicKey ? archivedByOwner?.[publicKey] ?? [] : []),
    [publicKey, archivedByOwner],
  )
  const [draftsByKey, setDraftsByKey] = useState<Record<string, string>>({})
  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      if (!publicKey) { setDraftsByKey({}); return }
      void readAllDrafts().then((map) => {
        if (!cancelled) setDraftsByKey(map)
      })
    }
    refresh()
    const unsubDrafts = subscribeDrafts(refresh)
    const unsubKey = registerRehydrate(refresh)
    return () => {
      cancelled = true
      unsubDrafts()
      unsubKey()
    }
  }, [publicKey, conversations.length, groups.length])
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null)
  const [confirmDeleteFor, setConfirmDeleteFor] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'groups' | 'requests' | 'archived'>('all')
  // Ricerca UNIFICATA: oltre a filtrare le conversazioni per nome/npub (sincrono,
  // sotto), cerchiamo anche nel CONTENUTO dei messaggi via searchMessages (async,
  // decifra at-rest). Debounce per non decifrare l'intero DB a ogni tasto.
  const [{ results: msgHits, isSearching, hasMore, failed }, setMessageSearch] = useState(emptySearch<DecryptedMessage>)
  const searchRunner = useMemo(() => debouncedSearch<DecryptedMessage>(
    (term, signal, limit) => searchMessages(term, { signal, limit }), setMessageSearch,
  ), [])
  const menuRef = useRef<HTMLDivElement>(null)
  // mountedRef: signal che si cancella solo all'unmount del componente, non ad ogni
  // cambio di `conversations`. Il pattern precedente (signal.cancelled = true nel
  // cleanup dell'effect) causava la cancellazione dei fetch profilo ad ogni messaggio
  // live in arrivo, impedendo che store.setProfile venisse mai chiamato in chat attive.
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => () => searchRunner.dispose(), [searchRunner])
  function changeSearch(value: string) {
    setSearch(value)
    // Invalidate and abort immediately, including while the next debounce waits.
    searchRunner.update(value, 200, 250)
  }

  useEffect(() => {
    if (!nostrClient) return
    const signal = { get cancelled() { return !mountedRef.current } }
    conversations.forEach(conv => {
      if (!isStale(conv.contactPubkey)) return
      fetchAndStoreProfile(nostrClient, conv.contactPubkey, signal)
        .catch(err => console.warn('[ConversationList] fetchProfile errore:', err))
    })
    // Anche i mittenti degli inviti pendenti: sapere CHI invita è il punto
    // della conferma esplicita.
    pendingGroupInvites.forEach(inv => {
      if (!isStale(inv.senderPubkey)) return
      fetchAndStoreProfile(nostrClient, inv.senderPubkey, signal)
        .catch(err => console.warn('[ConversationList] fetchProfile errore:', err))
    })
  }, [conversations, pendingGroupInvites, nostrClient]) // eslint-disable-line

  useEffect(() => {
    if (!ctxMenu) return
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setCtxMenu(null)
        setConfirmDeleteFor(null)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [ctxMenu])

  const openCtxMenu = (x: number, y: number, id: string, isGroup = false) => {
    setCtxMenu({ x, y, id, isGroup })
    setConfirmDeleteFor(null)
  }

  const handleContextMenu = (e: React.MouseEvent, id: string, isGroup = false) => {
    e.preventDefault()
    openCtxMenu(e.clientX, e.clientY, id, isGroup)
  }

  const handleOptionsButton = (e: React.MouseEvent<HTMLButtonElement>, id: string, isGroup = false) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    openCtxMenu(rect.left, rect.bottom + 4, id, isGroup)
  }

  const handleDeleteConversation = async (pubkey: string) => {
    setCtxMenu(null)
    setConfirmDeleteFor(null)
    if (publicKey) {
      setManualUnread(publicKey, pubkey, false)
      setArchived(publicKey, pubkey, false)
    }
    await deleteMessagesByConversation(pubkey)
    await deleteCallsByConversation(pubkey)
    recordConversationCallsCleared(pubkey)
    deleteConversation(pubkey)
  }

  const handleBlock = (pubkey: string) => {
    setCtxMenu(null)
    setConfirmDeleteFor(null)
    if (!publicKey) return
    useBlockStore.getState().block(publicKey, pubkey)
    // Sync opt-in della mute list cifrata (no-op se disabilitato).
    pushMuteList(publicKey, loginMethod ?? 'generated')
    // Se la conversazione bloccata è quella aperta, chiudila.
    if (useChatStore.getState().activeConversation === pubkey) {
      useChatStore.getState().clearActiveConversation()
    }
  }

  // Nascondi le conversazioni con utenti bloccati (block locale). I dati restano
  // in DB: sbloccare ripristina la conversazione senza perdere la cronologia.
  const visibleConversations = blocked.length > 0
    ? conversations.filter(conv => !blocked.includes(conv.contactPubkey))
    : conversations

  const { accepted: acceptedConversations, requests: requestConversations } = useMemo(
    () =>
      partitionConversations(visibleConversations, {
        myPubkey: publicKey,
        savedContacts: savedContactsSet,
        nicknames,
      }),
    [visibleConversations, publicKey, savedContactsSet, nicknames],
  )

  const activeAccepted = useMemo(
    () => acceptedConversations.filter((c) => !archivedSet.has(c.contactPubkey)),
    [acceptedConversations, archivedSet],
  )
  const activeRequests = useMemo(
    () => requestConversations.filter((c) => !archivedSet.has(c.contactPubkey)),
    [requestConversations, archivedSet],
  )
  const activeGroups = useMemo(
    () => groups.filter((g) => !archivedSet.has(g.groupId)),
    [groups, archivedSet],
  )
  const archivedConversations = useMemo(
    () => visibleConversations.filter((c) => archivedSet.has(c.contactPubkey)),
    [visibleConversations, archivedSet],
  )
  const archivedGroups = useMemo(
    () => groups.filter((g) => archivedSet.has(g.groupId)),
    [groups, archivedSet],
  )
  const archivedCount = archivedConversations.length + archivedGroups.length

  useEffect(() => {
    if (activeGroups.length === 0 && chatFilter === 'groups') setChatFilter('all')
  }, [activeGroups.length, chatFilter])

  useEffect(() => {
    if (activeRequests.length === 0 && chatFilter === 'requests') setChatFilter('all')
  }, [activeRequests.length, chatFilter])

  useEffect(() => {
    if (archivedCount === 0 && chatFilter === 'archived') setChatFilter('all')
  }, [archivedCount, chatFilter])

  const q = search.trim().toLowerCase()
  const savedTitle = t('chat.savedMessages.title')
  const isConvUnread = (c: { contactPubkey: string; unreadCount: number }) =>
    c.unreadCount > 0 || manualUnreadSet.has(c.contactPubkey)
  const isGroupUnread = (g: { groupId: string; unreadCount: number }) =>
    g.unreadCount > 0 || manualUnreadSet.has(g.groupId)
  const unreadChatsCount =
    activeAccepted.filter(isConvUnread).length +
    activeGroups.filter(isGroupUnread).length

  const baseConversations = q
    ? visibleConversations
    : chatFilter === 'archived'
    ? archivedConversations
    : chatFilter === 'requests'
    ? activeRequests
    : activeAccepted

  const filteredRaw = (q
    ? baseConversations.filter(conv => {
        const isSelf = Boolean(publicKey && conv.contactPubkey === publicKey)
        const profile = getProfile(conv.contactPubkey)
        const nickname = getNickname(conv.contactPubkey)
        const name = (isSelf ? savedTitle : resolveDisplayName(nickname, profile, conv.contactPubkey)).toLowerCase()
        const npub = nip19.npubEncode(conv.contactPubkey).toLowerCase()
        return name.includes(q) || npub.includes(q)
      })
    : baseConversations
  ).filter(conv => {
    if (q) return true
    if (chatFilter === 'groups') return false
    if (chatFilter === 'unread') return isConvUnread(conv)
    return true
  })
  const filtered = sortWithPinned(filteredRaw, (c) => c.contactPubkey, pinnedSet)
  const filteredGroupsRaw = (q
    ? groups.filter(g => g.name.toLowerCase().includes(q))
    : chatFilter === 'archived'
    ? archivedGroups
    : activeGroups
  ).filter(g => {
    if (q) return true
    if (chatFilter === 'archived') return true
    if (chatFilter === 'requests') return false
    if (chatFilter === 'unread') return isGroupUnread(g)
    return true
  })
  const filteredGroups = sortWithPinned(filteredGroupsRaw, (g) => g.groupId, pinnedSet)

  // Risultati della ricerca per contenuto, raggruppati per conversazione. Escludiamo
  // i DM bloccati e i gruppi non più presenti nella lista (es. abbandonati), coerente
  // con ciò che l'utente può aprire dalla lista.
  const hitGroups = (() => {
    if (!q || msgHits.length === 0) return [] as { key: string; isGroup: boolean; msgs: DecryptedMessage[] }[]
    const map = new Map<string, DecryptedMessage[]>()
    for (const m of msgHits) {
      const key = m.conversationId
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(m)
    }
    return Array.from(map.entries())
      .map(([key, msgs]) => ({ key, isGroup: HIT_UUID_RE.test(key), msgs }))
      .filter(({ key, isGroup }) => isGroup ? groups.some(g => g.groupId === key) : !blocked.includes(key))
  })()
  const hitCount = hitGroups.reduce((n, h) => n + h.msgs.length, 0)

  if (visibleConversations.length === 0 && groups.length === 0 && pendingGroupInvites.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12 gap-4">
        <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center">
          <Icon name="chat" className="w-7 h-7" />
        </div>
        <div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('chat.empty.title')}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('chat.empty.body')}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-2.5">
          {onNewChat && (
            <button
              onClick={onNewChat}
              className="inline-flex items-center gap-1.5 px-5 py-2 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium rounded-xl hover:brightness-110 transition"
            >
              <Icon name="plus" className="w-4 h-4" />
              {t('chat.empty.start')}
            </button>
          )}
          {publicKey && (
            <button
              onClick={() => onSelect(publicKey)}
              className="inline-flex items-center gap-1.5 px-4 py-2 touch:min-h-11 border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface text-gray-700 dark:text-gray-200 text-sm font-medium rounded-xl hover:bg-gray-50 dark:hover:bg-amoled-elevated transition"
            >
              <Icon name="bookmark" className="w-4 h-4 text-primary dark:text-purple-400" />
              {savedTitle}
            </button>
          )}
        </div>
        <div className="w-full max-w-xs">
          <BackupRestoreBanner />
        </div>
      </div>
    )
  }

  const hasGroups = activeGroups.length > 0
  const hasPrivate = baseConversations.length > 0
  const bothSections = filtered.length > 0 && filteredGroups.length > 0 && chatFilter !== 'requests'

  // Intestazione di sezione: il titolo collassa/espande la sezione; la freccia
  // la sposta su/giù (mostrata solo se entrambe le sezioni sono presenti). #ux
  const sectionHeader = (id: SectionId, label: string, count: number) => {
    const isCollapsed = collapsed[id]
    const isFirst = order[0] === id
    return (
      <li className="flex items-center justify-between px-4 py-1.5 bg-gray-50 dark:bg-amoled-elevated border-b border-gray-100 dark:border-amoled-border">
        <button
          onClick={() => toggleCollapsed(id)}
          aria-expanded={!isCollapsed}
          className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
        >
          <span className={`inline-block transition-transform ${isCollapsed ? '' : 'rotate-90'}`} aria-hidden="true">›</span>
          {label}
          <span className="font-normal text-gray-500 dark:text-gray-400">{count}</span>
        </button>
        {bothSections && (
          <button
            onClick={() => moveSection(id, isFirst ? 'down' : 'up')}
            aria-label={
              isFirst
                ? t('chat.sections.moveDown', { label })
                : t('chat.sections.moveUp', { label })
            }
            title={isFirst ? t('chat.sections.moveDownShort') : t('chat.sections.moveUpShort')}
            className="w-6 h-6 flex items-center justify-center rounded text-sm text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors"
          >
            {isFirst ? '↓' : '↑'}
          </button>
        )}
      </li>
    )
  }

  return (
    <>
      <BackupRestoreBanner />
      {/* Barra di ricerca, visibile solo con almeno una conversazione */}
      <div className="px-3 py-2 border-b border-gray-100 dark:border-amoled-border shrink-0">
        <div className="relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-600 pointer-events-none">
            <Icon name="search" className="w-4 h-4" />
          </span>
          <input
            type="text"
            placeholder={t('chat.search.placeholder')}
            value={search}
            onChange={e => changeSearch(e.target.value)}
            className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-[#f3eeff] dark:bg-amoled-elevated border-0 text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          {search && (
            <button
              onClick={() => changeSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 flex items-center"
              aria-label={t('chat.search.clear')}
            >
              <Icon name="close" className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 mt-2" role="tablist" aria-label={t('chat.filter.all')}>
          {([
            'all',
            'unread',
            ...(hasGroups ? (['groups'] as const) : []),
            ...(activeRequests.length > 0 ? (['requests'] as const) : []),
            ...(archivedCount > 0 ? (['archived'] as const) : []),
          ] as const).map((tab) => {
            const active = chatFilter === tab
            const label =
              tab === 'all'
                ? t('chat.filter.all')
                : tab === 'unread'
                ? t('chat.filter.unread')
                : tab === 'groups'
                ? t('chat.filter.groups')
                : tab === 'requests'
                ? t('chat.filter.requests')
                : t('chat.filter.archived')
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setChatFilter(tab)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  active
                    ? 'bg-primary text-white'
                    : 'bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200/80 dark:hover:bg-amoled-muted'
                }`}
              >
                <span>{label}</span>
                {tab === 'unread' && unreadChatsCount > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] leading-4 tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-primary/15 text-primary dark:text-purple-300'
                    }`}
                  >
                    {unreadChatsCount}
                  </span>
                )}
                {tab === 'requests' && activeRequests.length > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] leading-4 tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'
                    }`}
                  >
                    {activeRequests.length}
                  </span>
                )}
                {tab === 'archived' && archivedCount > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] leading-4 tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-gray-200 text-gray-700 dark:bg-amoled-muted dark:text-gray-200'
                    }`}
                  >
                    {archivedCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      <ul className="overflow-y-auto overflow-x-hidden overscroll-x-none flex-1 min-h-0">
        {/* Inviti ai gruppi in attesa di consenso (group_key da mittente non
            verificabile per gruppo sconosciuto, vedi groupKeyTrust.ts).
            Sempre in cima: richiedono una decisione esplicita dell'utente. */}
        {pendingGroupInvites.length > 0 && chatFilter !== 'requests' && chatFilter !== 'archived' && (
          <>
            <li className="flex items-center justify-between px-4 py-1.5 bg-amber-50 dark:bg-amber-950/20 border-b border-amber-100 dark:border-amber-900/40">
              <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                {t('chat.invites.title')}
                <span className="ml-1 font-normal text-amber-700 dark:text-amber-300">{pendingGroupInvites.length}</span>
              </span>
            </li>
            {pendingGroupInvites.map(inv => {
              const profile = getProfile(inv.senderPubkey)
              const senderName = resolveDisplayName(getNickname(inv.senderPubkey), profile, inv.senderPubkey)
              const inviteName = inv.groupName ?? inv.groupId.slice(0, 8)
              return (
                <li key={`${inv.groupId}:${inv.senderPubkey}`} className="flex items-center gap-3 px-4 py-3 border-b border-gray-50 dark:border-amoled-border">
                  <div className="w-10 h-10 rounded-full bg-amber-500 flex items-center justify-center shrink-0">
                    <span className="text-white text-sm font-bold">{inviteName.charAt(0).toUpperCase()}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{inviteName}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{t('chat.invites.from', { name: senderName })}</p>
                    {/* TOFU visibile (decisione 28 lug): nei gruppi Tipo A non
                        esiste un roster centrale, il primo invito È il bootstrap
                        di fiducia e l'invitante diventa l'admin nella nostra
                        vista. Lo diciamo esplicitamente invece di farlo in
                        silenzio, così l'utente sa CHI sta accettando di fidarsi. */}
                    <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5 leading-snug">
                      <Trans k="chat.invites.becomesAdmin" vars={{ name: senderName }} code={Forte} />
                    </p>
                    {/* F-44: la lista membri dichiarata nell'invito viene accettata
                        per intero, ruoli admin compresi, dirlo solo per l'invitante
                        era una mezza verità. Non elenchiamo i nomi perché l'invito
                        non li porta in forma verificabile: la dichiarazione onesta
                        è questa. */}
                    <p className="text-xs text-amber-600/80 dark:text-amber-500/80 mt-0.5 leading-snug">
                      {t('chat.invites.declaresMembers')}
                    </p>
                  </div>
                  <button
                    onClick={() => onAcceptGroupInvite?.(inv)}
                    className="px-2.5 py-1 text-xs bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors font-medium shrink-0"
                  >
                    {t('chat.invites.accept')}
                  </button>
                  <button
                    onClick={() => onDeclineGroupInvite?.(inv)}
                    className="w-6 h-6 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                    title={t('chat.invites.decline')}
                    aria-label={t('chat.invites.decline')}
                  >
                    <Icon name="close" className="w-3.5 h-3.5" />
                  </button>
                </li>
              )
            })}
          </>
        )}
        {!q && chatFilter === 'all' && requestConversations.length > 0 && (
          <li className="border-b border-amber-100 dark:border-amber-900/40 bg-amber-50/70 dark:bg-amber-950/20">
            <button
              type="button"
              onClick={() => setChatFilter('requests')}
              className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-amber-100/60 dark:hover:bg-amber-950/35 transition-colors"
            >
              <div className="w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 flex items-center justify-center shrink-0">
                <Icon name="shield" className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-amber-900 dark:text-amber-100 truncate">
                  {t('chat.requests.bannerTitle')}
                </p>
                <p className="text-xs text-amber-800 dark:text-amber-200 truncate">
                  {t('chat.requests.bannerSubtitle', { count: requestConversations.length })}
                </p>
              </div>
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-100 text-xs font-semibold flex items-center justify-center tabular-nums shrink-0">
                {requestConversations.length}
              </span>
            </button>
          </li>
        )}
        {order.map((id) => {
          // --- Sezione Gruppi ---
          if (id === 'groups') {
            if (!hasGroups || chatFilter === 'requests' || ((q || chatFilter === 'unread') && filteredGroups.length === 0)) return null
            return (
              <Fragment key="groups">
                {sectionHeader('groups', t('chat.section.groups'), filteredGroups.length)}
                {!collapsed.groups && filteredGroups.map(group => {
              const isActive = activeGroup === group.groupId
              const isManualUnread = manualUnreadSet.has(group.groupId)
              const hasUnread = group.unreadCount > 0 || isManualUnread
              const isPinned = pinnedSet.has(group.groupId)
              const isMuted = mutedSet.has(group.groupId)
              const groupDraftText = showConversationPreview
                ? (draftsByKey[`group:${group.groupId}`]?.trim().replace(/\s+/g, ' ') ?? '')
                : ''
              const lastTime = group.lastMessageAt > 0
                ? formatDistanceToNow(group.lastMessageAt * 1000, { addSuffix: true, locale: dataLocale })
                : ''
              return (
                <li key={group.groupId} className="relative group">
                  <button
                    onClick={() => onSelectGroup?.(group.groupId)}
                    onContextMenu={(e) => handleContextMenu(e, group.groupId, true)}
                    className={`w-full flex items-center gap-3 px-4 py-3 pr-10 touch:pr-14 text-left hover:bg-obsidian-tint/50 dark:hover:bg-amoled-elevated transition-[background-color,border-color] duration-150 border-b border-gray-50 dark:border-amoled-border ${
                      isActive ? 'bg-obsidian-tint/90 dark:bg-purple-500/[0.12] border-l-[3px] border-l-primary dark:border-l-purple-400' : ''
                    }`}
                  >
                    {/* #8: la foto remota è caricata solo col gate privacy
                        (evita IP leak/tracking pixel). Il gate vive dentro
                        GroupAvatar, uno solo per tutta l'app. */}
                    <GroupAvatar name={group.name} picture={group.picture} size="lg" />
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline">
                        <span className={`text-sm truncate ${hasUnread ? 'font-semibold' : 'font-medium'} text-gray-900 dark:text-gray-100`}>
                          {group.name}
                          <span className="ml-1 inline-flex align-[-2px] text-purple-500 dark:text-purple-400" title={t(
                              group.groupType === 'small'
                                ? 'chat.group.type.small'
                                : 'chat.group.type.encrypted',
                            )}>
                            <Icon name={group.groupType === 'small' ? 'contacts' : 'key'} className="w-3.5 h-3.5" />
                          </span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0 ml-2">
                          {isPinned && (
                            <span className="text-primary dark:text-purple-400" title={t('chat.conv.pinned')}>
                              <Icon name="pin" className="w-3 h-3" />
                            </span>
                          )}
                          {isMuted && (
                            <span className="text-gray-400 dark:text-gray-500" title={t('chat.conv.muted')}>
                              <Icon name="bellOff" className="w-3 h-3" />
                            </span>
                          )}
                          <span className={`text-xs ${hasUnread ? 'text-purple-600 dark:text-purple-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                            {lastTime}
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        {groupDraftText ? (
                          <p className="text-xs truncate text-gray-600 dark:text-gray-300">
                            <span className="font-medium text-amber-700 dark:text-amber-400">{t('chat.conv.draftPrefix')}</span>{' '}
                            {groupDraftText}
                          </p>
                        ) : (
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                            {t('chat.group.meta', {
                              members: t('chat.group.members', { count: group.members.length }),
                              access: t(
                                group.access === 'open'
                                  ? 'chat.group.access.open'
                                  : 'chat.group.access.closed',
                              ),
                            })}
                          </p>
                        )}
                        {group.unreadCount > 0 ? (
                          <span className="relative shrink-0 inline-flex items-center justify-center">
                            {!isMuted && <span className="animate-ping absolute w-full h-full rounded-full bg-purple-400 opacity-40" />}
                            <span className={`motion-pop-in relative min-w-[18px] h-[18px] px-1 rounded-full text-xs font-bold flex items-center justify-center leading-none ${
                              isMuted ? 'bg-gray-300 dark:bg-gray-700 text-gray-700 dark:text-gray-200' : 'bg-purple-600 text-white shadow-violet-sm'
                            }`}>
                              {group.unreadCount > 99 ? '99+' : group.unreadCount}
                            </span>
                          </span>
                        ) : isManualUnread && (
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              isMuted ? 'bg-gray-400 dark:bg-gray-600' : 'bg-purple-600'
                            }`}
                            aria-label={t('chat.filter.unread')}
                          />
                        )}
                      </div>
                    </div>
                  </button>
                  <button
                    onClick={(e) => handleOptionsButton(e, group.groupId, true)}
                    className="absolute right-2 touch:right-1 top-1/2 -translate-y-1/2 w-6 h-6 touch:w-11 touch:h-11 rounded-md flex items-center justify-center text-gray-500 dark:text-gray-400 opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-100 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-all"
                    aria-label={t('chat.conv.options', { name: group.name })}
                    aria-haspopup="true"
                    aria-expanded={ctxMenu?.id === group.groupId}
                  >
                    ⋯
                  </button>
                </li>
              )
            })}
              </Fragment>
            )
          }

          // --- Sezione Chat private ---
          if (!hasPrivate || chatFilter === 'groups' || ((q || chatFilter === 'unread') && filtered.length === 0)) return null
          return (
            <Fragment key="private">
              {!q && chatFilter === 'requests' ? (
                <li className="px-4 py-2.5 text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-amoled-surface border-b border-gray-100 dark:border-amoled-border">
                  {t('chat.requests.listHint')}
                </li>
              ) : (
                sectionHeader('private', t('chat.section.private'), filtered.length)
              )}
              {(chatFilter === 'requests' && !q ? true : !collapsed.private) && filtered.map((conv) => {
          const isSelf = Boolean(publicKey && conv.contactPubkey === publicKey)
          const profile = getProfile(conv.contactPubkey)
          const nickname = isSelf ? undefined : getNickname(conv.contactPubkey)
          const displayName = isSelf ? savedTitle : resolveDisplayName(nickname, profile, conv.contactPubkey)
          const isActive = activeConversation === conv.contactPubkey
          const isManualUnread = manualUnreadSet.has(conv.contactPubkey)
          const hasUnread = conv.unreadCount > 0 || isManualUnread
          const isPinned = pinnedSet.has(conv.contactPubkey)
          const isMuted = mutedSet.has(conv.contactPubkey)
          const draftText = showConversationPreview
            ? (draftsByKey[conv.contactPubkey]?.trim().replace(/\s+/g, ' ') ?? '')
            : ''
          const lastText = showConversationPreview ? (conv.lastMessage?.content ?? '') : ''
          const lastMedia = showConversationPreview && !conv.lastMessage?.content ? conv.lastMessage?.mediaType : undefined
          const lastMediaKey = lastMedia ? MEDIA_LABEL_KEY[lastMedia] : undefined
          const lastMediaLabel = lastMedia
            ? lastMediaKey
              ? t(lastMediaKey)
              : `[${lastMedia}]`
            : ''
          // Thumbnail SOLO per immagini GIÀ decifrate (cache-only: nessun fetch/
          // decrypt in sidebar → nessun IP leak). Cache miss → resta l'etichetta.
          // FL-21: la cache si interroga con TUTTI i parametri del media, non col
          // solo url. Se manca uno dei campi, nessuna thumbnail: la sidebar non
          // scarica e non decifra, quindi l'alternativa sarebbe indovinare.
          const lm = conv.lastMessage
          const lastThumb =
            lastMedia === 'image' && lm?.mediaUrl && lm.mediaKey && lm.mediaNonce
              ? getCachedDecryptedMediaUrl(
                  lm.mediaUrl,
                  lm.mediaKey,
                  lm.mediaNonce,
                  lm.mediaHash ?? '',
                  lm.mediaMime ?? '',
                )
              : null
          const activityAt = conversationActivityAt(conv)
          const showCall = shouldShowCallPreview(conv)
          const callMissed = Boolean(showCall && conv.lastCall && isIncomingMissedCall(conv.lastCall))
          const lastTime = activityAt > 0
            ? formatDistanceToNow(activityAt * 1000, { addSuffix: true, locale: dataLocale })
            : ''

          return (
            <li key={conv.contactPubkey} className="relative group">
              <button
                onClick={() => onSelect(conv.contactPubkey)}
                onContextMenu={(e) => handleContextMenu(e, conv.contactPubkey)}
                className={`w-full flex items-center gap-3 px-4 py-3 pr-10 touch:pr-14 text-left hover:bg-obsidian-tint/50 dark:hover:bg-amoled-elevated transition-[background-color,border-color] duration-150 border-b border-gray-50 dark:border-amoled-border ${
                  isActive ? 'bg-obsidian-tint/90 dark:bg-purple-500/[0.12] border-l-[3px] border-l-primary dark:border-l-purple-400' : ''
                }`}
              >
                {isSelf ? (
                  <SavedMessagesAvatar size="md" />
                ) : (
                  <Avatar
                    pubkey={conv.contactPubkey}
                    picture={profile?.picture}
                    name={profile?.display_name ?? profile?.name}
                    size="md"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-baseline">
                    <span className={`text-sm truncate ${hasUnread ? 'font-semibold text-gray-900 dark:text-gray-100' : 'font-medium text-gray-900 dark:text-gray-100'}`}>
                      {displayName}
                      {nickname && (
                        <span className="ml-1 text-xs text-purple-500 dark:text-purple-400 font-normal">{t('chat.nicknameBadge')}</span>
                      )}
                    </span>
                    <span className="flex items-center gap-1 shrink-0 ml-2">
                      {isPinned && (
                        <span className="text-primary dark:text-purple-400" title={t('chat.conv.pinned')}>
                          <Icon name="pin" className="w-3 h-3" />
                        </span>
                      )}
                      {isMuted && (
                        <span className="text-gray-400 dark:text-gray-500" title={t('chat.conv.muted')}>
                          <Icon name="bellOff" className="w-3 h-3" />
                        </span>
                      )}
                      <span className={`text-xs ${hasUnread ? 'text-purple-600 dark:text-purple-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                        {lastTime}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    {draftText ? (
                      <span className="text-xs truncate text-gray-600 dark:text-gray-300 min-w-0 flex-1">
                        <span className="font-medium text-amber-700 dark:text-amber-400">{t('chat.conv.draftPrefix')}</span>{' '}
                        {draftText}
                      </span>
                    ) : showCall && conv.lastCall ? (
                      showConversationPreview ? (
                        <span
                          className={`flex items-center gap-1.5 min-w-0 flex-1 text-xs ${
                            callMissed
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : hasUnread
                              ? 'text-gray-800 dark:text-gray-200 font-medium'
                              : 'text-gray-500 dark:text-gray-400'
                          }`}
                        >
                          <Icon name={conv.lastCall.media === 'video' ? 'video' : 'phone'} className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{formatCallLabel(conv.lastCall, t)}</span>
                        </span>
                      ) : (
                        <span className="text-xs truncate text-gray-500 dark:text-gray-400 min-w-0 flex-1">•••</span>
                      )
                    ) : (
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        {lastThumb && (
                          <img src={lastThumb} alt="" referrerPolicy="no-referrer" className="w-4 h-4 rounded object-cover shrink-0" />
                        )}
                        <span className={`text-xs truncate ${hasUnread ? 'text-gray-800 dark:text-gray-200 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                          {showConversationPreview
                            ? (lastText || (lastThumb ? '' : lastMediaLabel) || (conv.lastMessage ? '…' : ''))
                            : (conv.lastMessage ? '•••' : '')}
                        </span>
                      </span>
                    )}
                    {conv.unreadCount > 0 ? (
                      <span className="relative shrink-0 inline-flex items-center justify-center">
                        {!isMuted && <span className="animate-ping absolute w-full h-full rounded-full bg-purple-400 opacity-40" />}
                        <span className={`motion-pop-in relative min-w-[18px] h-[18px] px-1 rounded-full text-xs font-bold flex items-center justify-center leading-none ${
                          isMuted ? 'bg-gray-300 dark:bg-gray-700 text-gray-700 dark:text-gray-200' : 'bg-purple-600 text-white shadow-violet-sm'
                        }`}>
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </span>
                      </span>
                    ) : isManualUnread && (
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          isMuted ? 'bg-gray-400 dark:bg-gray-600' : 'bg-purple-600'
                        }`}
                        aria-label={t('chat.filter.unread')}
                      />
                    )}
                  </div>
                </div>
              </button>

              {/* Bottone opzioni: su touch sempre visibile e con bersaglio 44px (W-UX-7). */}
              <button
                onClick={(e) => handleOptionsButton(e, conv.contactPubkey)}
                className="absolute right-2 touch:right-1 top-1/2 -translate-y-1/2 w-6 h-6 touch:w-11 touch:h-11 rounded-md flex items-center justify-center text-gray-500 dark:text-gray-400 opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-100 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-all"
                aria-label={t('chat.conv.options', { name: displayName })}
                aria-haspopup="true"
                aria-expanded={ctxMenu?.id === conv.contactPubkey}
              >
                ⋯
              </button>
            </li>
          )
              })}
            </Fragment>
          )
        })}

        {/* Nei messaggi: ricerca per CONTENUTO (unificata con il filtro nomi sopra).
            Include DM e gruppi il cui testo contiene la query. */}
        {q && hitGroups.length > 0 && (
          <>
            <li className="flex items-center px-4 py-1.5 bg-gray-50 dark:bg-amoled-muted/40 border-b border-gray-100 dark:border-amoled-border">
              <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                {t('chat.section.inMessages')}
                <span className="ml-1 font-normal text-gray-500 dark:text-gray-400">{hitCount}</span>
              </span>
            </li>
            {hitGroups.map(({ key, isGroup, msgs }) => {
              const first = msgs[0]
              const isSelfHit = !isGroup && Boolean(publicKey && key === publicKey)
              const dmProfile = isGroup ? undefined : getProfile(key)
              const g = isGroup ? groups.find(gr => gr.groupId === key) : undefined
              const name = isGroup
                ? (g?.name ?? key.slice(0, 8) + '…')
                : isSelfHit
                  ? savedTitle
                  : resolveDisplayName(getNickname(key), dmProfile, key)
              return (
                <li key={`hit:${key}`}>
                  <button
                    onClick={() => isGroup ? onSelectGroup?.(key, first.id) : onSelect(key, first.id)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors border-b border-gray-50 dark:border-amoled-border"
                  >
                    {isGroup ? (
                      <GroupAvatar name={name} picture={g?.picture} size="lg" />
                    ) : isSelfHit ? (
                      <SavedMessagesAvatar size="md" />
                    ) : (
                      <Avatar pubkey={key} picture={dmProfile?.picture} name={dmProfile?.display_name ?? dmProfile?.name} size="md" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline">
                        <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {name}
                          {isGroup && <span className="ml-1 text-xs text-purple-500 dark:text-purple-400 font-normal">{t('chat.group.badge')}</span>}
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0 ml-2 bg-gray-100 dark:bg-amoled-muted rounded-full px-2 py-0.5">
                          {msgs.length}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                        {highlightSnippet(searchHitText(first, search), search)}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })}
          </>
        )}
        {!q && chatFilter === 'all' && filtered.length === 0 && filteredGroups.length === 0 && archivedCount > 0 && pendingGroupInvites.length === 0 && (
          <li className="px-4 py-8 text-center space-y-3">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('chat.filter.allArchived')}
            </p>
            <button
              type="button"
              onClick={() => setChatFilter('archived')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
            >
              <Icon name="archive" className="w-3.5 h-3.5" />
              <span>{t('chat.filter.archived')} ({archivedCount})</span>
            </button>
          </li>
        )}
        {!q && chatFilter === 'unread' && filtered.length === 0 && filteredGroups.length === 0 && (
          <li className="px-4 py-8 text-center text-xs text-gray-500 dark:text-gray-400">
            {t('chat.filter.emptyUnread')}
          </li>
        )}
        {q && !isSearching && !failed && filtered.length === 0 && filteredGroups.length === 0 && hitGroups.length === 0 && (
          <li className="px-4 py-8 text-center text-xs text-gray-500 dark:text-gray-400">
            {t('chat.search.noResults', { query: search })}
          </li>
        )}
        {q && (isSearching || failed || hasMore) && (
          <li className="px-4 py-3 text-sm text-gray-500" aria-live="polite">
            {isSearching ? t('ui.loading') : failed ? t('search.error') : (
              <button className="text-purple-600 dark:text-purple-400" onClick={() => searchRunner.update(search, msgHits.length + 200, 0)}>
                {t('search.more')}
              </button>
            )}
          </li>
        )}
      </ul>

      {/* Context menu tasto destro con conferma inline */}
      {ctxMenu && (
        <div
          ref={menuRef}
          className="motion-popover-in origin-top-left fixed z-50 bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1 min-w-[200px]"
          style={{
            left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 216)),
            top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - ((publicKey ? 4 : 0) + 1) * 46 - 16)),
          }}
        >
          {!ctxMenu.isGroup && confirmDeleteFor === ctxMenu.id ? (
            <div className="px-4 py-3 space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('chat.conv.deleteConfirm')}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => handleDeleteConversation(ctxMenu.id)}
                  className="flex-1 py-1.5 touch:min-h-[40px] text-xs rounded-lg bg-red-500 text-white hover:bg-red-600 active:bg-red-700 transition-colors font-medium"
                >
                  {t('chat.conv.deleteShort')}
                </button>
                <button
                  onClick={() => setConfirmDeleteFor(null)}
                  className="flex-1 py-1.5 touch:min-h-[40px] text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
                >
                  {t('chat.conv.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {publicKey && (
                <>
                  <button
                    onClick={() => {
                      togglePin(publicKey, ctxMenu.id)
                      setCtxMenu(null)
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
                  >
                    <Icon name="pin" className="w-4 h-4 shrink-0" />
                    <span>{pinnedSet.has(ctxMenu.id) ? t('chat.conv.unpin') : t('chat.conv.pin')}</span>
                  </button>
                  <button
                    onClick={() => {
                      toggleMute(publicKey, ctxMenu.id)
                      setCtxMenu(null)
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
                  >
                    <Icon name={mutedSet.has(ctxMenu.id) ? 'bell' : 'bellOff'} className="w-4 h-4 shrink-0" />
                    <span>{mutedSet.has(ctxMenu.id) ? t('chat.conv.unmute') : t('chat.conv.mute')}</span>
                  </button>
                  <button
                    onClick={() => {
                      toggleArchive(publicKey, ctxMenu.id)
                      setCtxMenu(null)
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
                  >
                    <Icon name="archive" className="w-4 h-4 shrink-0" />
                    <span>{archivedSet.has(ctxMenu.id) ? t('chat.conv.unarchive') : t('chat.conv.archive')}</span>
                  </button>
                  {(() => {
                    const ctxHasUnread = ctxMenu.isGroup
                      ? ((groups.find((g) => g.groupId === ctxMenu.id)?.unreadCount ?? 0) > 0 || manualUnreadSet.has(ctxMenu.id))
                      : ((conversations.find((c) => c.contactPubkey === ctxMenu.id)?.unreadCount ?? 0) > 0 || manualUnreadSet.has(ctxMenu.id))
                    return (
                      <button
                        onClick={() => {
                          if (ctxHasUnread) {
                            setManualUnread(publicKey, ctxMenu.id, false)
                            if (ctxMenu.isGroup) markGroupRead(ctxMenu.id)
                            else {
                              useConversationPrefsStore.getState().markChatCallsRead(publicKey, ctxMenu.id)
                              markConversationRead(ctxMenu.id)
                            }
                          } else {
                            setManualUnread(publicKey, ctxMenu.id, true)
                          }
                          setCtxMenu(null)
                        }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
                      >
                        <Icon name={ctxHasUnread ? 'checks' : 'chat'} className="w-4 h-4 shrink-0" />
                        <span>{ctxHasUnread ? t('chat.conv.markRead') : t('chat.conv.markUnread')}</span>
                      </button>
                    )
                  })()}
                </>
              )}
              {!ctxMenu.isGroup && ctxMenu.id !== publicKey && (
                <button
                  onClick={() => handleBlock(ctxMenu.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
                >
                  <Icon name="ban" className="w-4 h-4 shrink-0" />
                  <span>{t('chat.conv.block')}</span>
                </button>
              )}
              {!ctxMenu.isGroup && (
                <button
                  onClick={() => setConfirmDeleteFor(ctxMenu.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 touch:min-h-[44px] text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-left"
                >
                  <Icon name="trash" className="w-4 h-4 shrink-0" />
                  <span>{t('chat.conv.delete')}</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}
