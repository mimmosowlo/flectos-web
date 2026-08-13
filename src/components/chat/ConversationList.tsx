import { Fragment, useEffect, useRef, useState } from 'react'
import { useChatStore } from '../../store/chatStore'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { pushMuteList } from '../../lib/nostr/nip51Mute'
import { resolveDisplayName } from '../../lib/displayName'
import { useGroupStore } from '../../store/groupStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useListLayoutStore, type SectionId } from '../../store/listLayoutStore'
import { deleteMessagesByConversation, searchMessages } from '../../lib/db/database'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import { nip19 } from 'nostr-tools'
import { formatDistanceToNow } from 'date-fns'
import { it } from 'date-fns/locale'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { getCachedDecryptedMediaUrl } from '../../lib/media/mediaCrypto'

// Etichetta leggibile del tipo di media nell'anteprima (invece di "[image]").
const MEDIA_LABEL_IT: Record<string, string> = { image: 'Immagine', video: 'Video', audio: 'Audio', file: 'Allegato' }
import type { NostrClient } from '../../lib/nostr/client'
import type { PendingGroupInvite, DecryptedMessage } from '../../types/nostr'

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
  onSelect: (pubkey: string) => void
  onSelectGroup?: (groupId: string) => void
  nostrClient: NostrClient | null
  onNewChat?: () => void
  onAcceptGroupInvite?: (invite: PendingGroupInvite) => void
  onDeclineGroupInvite?: (invite: PendingGroupInvite) => void
}

interface CtxMenu {
  x: number
  y: number
  pubkey: string
}

export function ConversationList({ onSelect, onSelectGroup, nostrClient, onNewChat, onAcceptGroupInvite, onDeclineGroupInvite }: Props) {
  const { conversations, activeConversation, deleteConversation } = useChatStore()
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  // NB: selezionare la mappa stabile e derivare l'array in render. Un selettore che
  // ritorna `?? []` crea un nuovo riferimento a ogni chiamata → loop infinito di
  // render con useSyncExternalStore (React #185).
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const blocked = publicKey ? blockedByOwner[publicKey] ?? [] : []
  const { groups, activeGroup, pendingGroupInvites } = useGroupStore()
  const { getProfile, isStale } = useProfileStore()
  const { getNickname } = useNicknameStore()
  const { showConversationPreview, showExternalAvatars } = useSettingsStore()
  const { collapsed, order, toggleCollapsed, moveSection } = useListLayoutStore()
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null)
  const [confirmDeleteFor, setConfirmDeleteFor] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  // Ricerca UNIFICATA: oltre a filtrare le conversazioni per nome/npub (sincrono,
  // sotto), cerchiamo anche nel CONTENUTO dei messaggi via searchMessages (async,
  // decifra at-rest). Debounce per non decifrare l'intero DB a ogni tasto.
  const [msgHits, setMsgHits] = useState<DecryptedMessage[]>([])
  const msgSearchRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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

  // Ricerca per contenuto messaggi, debounced. Aggiorna msgHits; si annulla se la
  // query cambia prima che la searchMessages precedente risolva (evita risultati stale).
  useEffect(() => {
    const term = search.trim()
    if (!term) { setMsgHits([]); return }
    if (msgSearchRef.current) clearTimeout(msgSearchRef.current)
    let cancelled = false
    msgSearchRef.current = setTimeout(() => {
      searchMessages(term)
        .then(hits => { if (!cancelled) setMsgHits(hits) })
        .catch(() => { if (!cancelled) setMsgHits([]) })
    }, 250)
    return () => { cancelled = true; if (msgSearchRef.current) clearTimeout(msgSearchRef.current) }
  }, [search])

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

  const openCtxMenu = (x: number, y: number, pubkey: string) => {
    setCtxMenu({ x, y, pubkey })
    setConfirmDeleteFor(null)
  }

  const handleContextMenu = (e: React.MouseEvent, pubkey: string) => {
    e.preventDefault()
    openCtxMenu(e.clientX, e.clientY, pubkey)
  }

  const handleOptionsButton = (e: React.MouseEvent<HTMLButtonElement>, pubkey: string) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    openCtxMenu(rect.left, rect.bottom + 4, pubkey)
  }

  const handleDeleteConversation = async (pubkey: string) => {
    setCtxMenu(null)
    setConfirmDeleteFor(null)
    await deleteMessagesByConversation(pubkey)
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

  const q = search.trim().toLowerCase()
  const filtered = q
    ? visibleConversations.filter(conv => {
        const profile = getProfile(conv.contactPubkey)
        const nickname = getNickname(conv.contactPubkey)
        const name = resolveDisplayName(nickname, profile, conv.contactPubkey).toLowerCase()
        const npub = nip19.npubEncode(conv.contactPubkey).toLowerCase()
        return name.includes(q) || npub.includes(q)
      })
    : visibleConversations

  // Risultati della ricerca per contenuto, raggruppati per conversazione. Escludiamo
  // i DM bloccati e i gruppi non più presenti nella lista (es. abbandonati) — coerente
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
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Nessuna conversazione</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            Condividi il tuo QR o incolla la npub di un contatto
          </p>
        </div>
        {onNewChat && (
          <button
            onClick={onNewChat}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium rounded-xl hover:brightness-110 transition"
          >
            <Icon name="plus" className="w-4 h-4" />
            Inizia una chat
          </button>
        )}
      </div>
    )
  }

  const hasGroups = groups.length > 0
  const hasPrivate = visibleConversations.length > 0
  const bothSections = hasGroups && hasPrivate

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
          className="flex items-center gap-1.5 text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider hover:text-gray-600 dark:hover:text-gray-400 transition-colors"
        >
          <span className={`inline-block transition-transform ${isCollapsed ? '' : 'rotate-90'}`} aria-hidden="true">›</span>
          {label}
          <span className="font-normal text-gray-300 dark:text-gray-700">{count}</span>
        </button>
        {bothSections && (
          <button
            onClick={() => moveSection(id, isFirst ? 'down' : 'up')}
            aria-label={isFirst ? `Sposta ${label} in basso` : `Sposta ${label} in alto`}
            title={isFirst ? 'Sposta in basso' : 'Sposta in alto'}
            className="w-6 h-6 flex items-center justify-center rounded text-sm text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors"
          >
            {isFirst ? '↓' : '↑'}
          </button>
        )}
      </li>
    )
  }

  return (
    <>
      {/* Barra di ricerca — visibile solo con almeno una conversazione */}
      <div className="px-3 py-2 border-b border-gray-100 dark:border-amoled-border shrink-0">
        <div className="relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-600 pointer-events-none">
            <Icon name="search" className="w-4 h-4" />
          </span>
          <input
            type="text"
            placeholder="Cerca chat e messaggi…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[#f3eeff] dark:bg-amoled-elevated border-0 text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 flex items-center"
              aria-label="Cancella ricerca"
            >
              <Icon name="close" className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <ul className="overflow-y-auto overflow-x-hidden overscroll-x-none flex-1 min-h-0">
        {/* Inviti ai gruppi in attesa di consenso (group_key da mittente non
            verificabile per gruppo sconosciuto — vedi groupKeyTrust.ts).
            Sempre in cima: richiedono una decisione esplicita dell'utente. */}
        {pendingGroupInvites.length > 0 && (
          <>
            <li className="flex items-center justify-between px-4 py-1.5 bg-amber-50 dark:bg-amber-950/20 border-b border-amber-100 dark:border-amber-900/40">
              <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                Inviti ai gruppi
                <span className="ml-1 font-normal text-amber-400 dark:text-amber-600">{pendingGroupInvites.length}</span>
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
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">Invito da {senderName}</p>
                    {/* TOFU visibile (decisione 28 lug): nei gruppi Tipo A non
                        esiste un roster centrale — il primo invito È il bootstrap
                        di fiducia e l'invitante diventa l'admin nella nostra
                        vista. Lo diciamo esplicitamente invece di farlo in
                        silenzio, così l'utente sa CHI sta accettando di fidarsi. */}
                    <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5 leading-snug">Accettando, <span className="font-medium">{senderName}</span> diventa l'admin di questo gruppo nella tua vista.</p>
                  </div>
                  <button
                    onClick={() => onAcceptGroupInvite?.(inv)}
                    className="px-2.5 py-1 text-xs bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors font-medium shrink-0"
                  >
                    Accetta
                  </button>
                  <button
                    onClick={() => onDeclineGroupInvite?.(inv)}
                    className="w-6 h-6 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                    title="Rifiuta"
                    aria-label="Rifiuta"
                  >
                    <Icon name="close" className="w-3.5 h-3.5" />
                  </button>
                </li>
              )
            })}
          </>
        )}
        {order.map((id) => {
          // --- Sezione Gruppi ---
          if (id === 'groups') {
            if (!hasGroups) return null
            return (
              <Fragment key="groups">
                {sectionHeader('groups', 'Gruppi', groups.length)}
                {!collapsed.groups && groups.map(group => {
              const isActive = activeGroup === group.groupId
              const hasUnread = group.unreadCount > 0
              const lastTime = group.lastMessageAt > 0
                ? formatDistanceToNow(group.lastMessageAt * 1000, { addSuffix: true, locale: it })
                : ''
              return (
                <li key={group.groupId} className="relative">
                  <button
                    onClick={() => onSelectGroup?.(group.groupId)}
                    className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors border-b border-gray-50 dark:border-amoled-border ${
                      isActive ? 'bg-purple-50 dark:bg-purple-950/30 border-l-2 border-l-purple-600' : ''
                    }`}
                  >
                    {/* Avatar gruppo: foto o prima lettera. #8: la foto remota è
                        caricata solo col gate privacy (evita IP leak/tracking pixel). */}
                    {group.picture && showExternalAvatars ? (
                      <img src={group.picture} alt={group.name} referrerPolicy="no-referrer" className="w-10 h-10 rounded-full object-cover shrink-0" />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-purple-600 flex items-center justify-center shrink-0">
                        <span className="text-white text-sm font-bold">{group.name.charAt(0).toUpperCase()}</span>
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline">
                        <span className={`text-sm truncate ${hasUnread ? 'font-semibold' : 'font-medium'} text-gray-900 dark:text-gray-100`}>
                          {group.name}
                          <span className="ml-1 inline-flex align-[-2px] text-purple-500 dark:text-purple-400" title={group.groupType === 'small' ? 'Gruppo' : 'Gruppo cifrato'}>
                            <Icon name={group.groupType === 'small' ? 'contacts' : 'key'} className="w-3.5 h-3.5" />
                          </span>
                        </span>
                        <span className={`text-xs shrink-0 ml-2 ${hasUnread ? 'text-purple-600 dark:text-purple-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                          {lastTime}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                          {group.members.length} membri · {group.access === 'open' ? 'aperto' : 'chiuso'}
                        </p>
                        {hasUnread && (
                          <span className="relative shrink-0 inline-flex items-center justify-center">
                            <span className="animate-ping absolute w-full h-full rounded-full bg-purple-400 opacity-40" />
                            <span className="relative min-w-[18px] h-[18px] px-1 rounded-full bg-purple-600 text-white text-xs font-bold flex items-center justify-center leading-none">
                              {group.unreadCount > 99 ? '99+' : group.unreadCount}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              )
            })}
              </Fragment>
            )
          }

          // --- Sezione Chat private ---
          if (!hasPrivate) return null
          return (
            <Fragment key="private">
              {sectionHeader('private', 'Chat private', visibleConversations.length)}
              {!collapsed.private && filtered.length === 0 && !(q && hitGroups.length > 0) && (
                <li className="px-4 py-8 text-center text-xs text-gray-400 dark:text-gray-600">
                  Nessuna chat o messaggio per "{search}"
                </li>
              )}
              {!collapsed.private && filtered.map((conv) => {
          const profile = getProfile(conv.contactPubkey)
          const nickname = getNickname(conv.contactPubkey)
          const displayName = resolveDisplayName(nickname, profile, conv.contactPubkey)
          const isActive = activeConversation === conv.contactPubkey
          const hasUnread = conv.unreadCount > 0
          const lastText = showConversationPreview ? (conv.lastMessage?.content ?? '') : ''
          const lastMedia = showConversationPreview && !conv.lastMessage?.content ? conv.lastMessage?.mediaType : undefined
          const lastMediaLabel = lastMedia ? (MEDIA_LABEL_IT[lastMedia] ?? `[${lastMedia}]`) : ''
          // Thumbnail SOLO per immagini GIÀ decifrate (cache-only: nessun fetch/
          // decrypt in sidebar → nessun IP leak). Cache miss → resta l'etichetta.
          const lastThumb = lastMedia === 'image' && conv.lastMessage?.mediaUrl
            ? getCachedDecryptedMediaUrl(conv.lastMessage.mediaUrl)
            : null
          const lastTime = conv.lastMessage
            ? formatDistanceToNow(conv.lastMessage.createdAt * 1000, { addSuffix: true, locale: it })
            : ''

          return (
            <li key={conv.contactPubkey} className="relative group">
              <button
                onClick={() => onSelect(conv.contactPubkey)}
                onContextMenu={(e) => handleContextMenu(e, conv.contactPubkey)}
                className={`w-full flex items-center gap-3 px-4 py-3 pr-10 text-left hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors border-b border-gray-50 dark:border-amoled-border ${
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
                      {nickname && (
                        <span className="ml-1 text-xs text-purple-500 dark:text-purple-400 font-normal">nick</span>
                      )}
                    </span>
                    <span className={`text-xs shrink-0 ml-2 ${hasUnread ? 'text-purple-600 dark:text-purple-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                      {lastTime}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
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
                    {hasUnread && (
                      <span className="relative shrink-0 inline-flex items-center justify-center">
                        <span className="animate-ping absolute w-full h-full rounded-full bg-purple-400 opacity-40" />
                        <span className="relative min-w-[18px] h-[18px] px-1 rounded-full bg-purple-600 text-white text-xs font-bold flex items-center justify-center leading-none">
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </button>

              {/* Bottone opzioni — accessibile da tastiera e hover */}
              <button
                onClick={(e) => handleOptionsButton(e, conv.contactPubkey)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-gray-400 dark:text-gray-600 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-all"
                aria-label={`Opzioni conversazione con ${displayName}`}
                aria-haspopup="true"
                aria-expanded={ctxMenu?.pubkey === conv.contactPubkey}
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
                Nei messaggi
                <span className="ml-1 font-normal text-gray-400 dark:text-gray-600">{hitCount}</span>
              </span>
            </li>
            {hitGroups.map(({ key, isGroup, msgs }) => {
              const first = msgs[0]
              const dmProfile = isGroup ? undefined : getProfile(key)
              const g = isGroup ? groups.find(gr => gr.groupId === key) : undefined
              const name = isGroup
                ? (g?.name ?? key.slice(0, 8) + '…')
                : resolveDisplayName(getNickname(key), dmProfile, key)
              return (
                <li key={`hit:${key}`}>
                  <button
                    onClick={() => isGroup ? onSelectGroup?.(key) : onSelect(key)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors border-b border-gray-50 dark:border-amoled-border"
                  >
                    {isGroup ? (
                      g?.picture && showExternalAvatars ? (
                        <img src={g.picture} alt={name} referrerPolicy="no-referrer" className="w-10 h-10 rounded-full object-cover shrink-0" />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-purple-600 flex items-center justify-center shrink-0">
                          <span className="text-white text-sm font-bold">{name.charAt(0).toUpperCase()}</span>
                        </div>
                      )
                    ) : (
                      <Avatar pubkey={key} picture={dmProfile?.picture} name={dmProfile?.display_name ?? dmProfile?.name} size="md" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline">
                        <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {name}
                          {isGroup && <span className="ml-1 text-xs text-purple-500 dark:text-purple-400 font-normal">gruppo</span>}
                        </span>
                        <span className="text-xs text-gray-400 dark:text-gray-600 shrink-0 ml-2 bg-gray-100 dark:bg-amoled-muted rounded-full px-2 py-0.5">
                          {msgs.length}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                        {highlightSnippet(first.content, search)}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })}
          </>
        )}
      </ul>

      {/* Context menu tasto destro con conferma inline */}
      {ctxMenu && (
        <div
          ref={menuRef}
          className="fixed z-50 bg-white dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-xl shadow-xl py-1 min-w-[200px]"
          style={{
            left: Math.min(ctxMenu.x, window.innerWidth - 216),
            top: Math.min(ctxMenu.y, window.innerHeight - 100),
          }}
        >
          {confirmDeleteFor === ctxMenu.pubkey ? (
            <div className="px-4 py-3 space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">Eliminare questa conversazione?</p>
              <div className="flex gap-2">
                <button
                  onClick={() => handleDeleteConversation(ctxMenu.pubkey)}
                  className="flex-1 py-1.5 text-xs rounded-lg bg-red-500 text-white hover:bg-red-600 active:bg-red-700 transition-colors font-medium"
                >
                  Elimina
                </button>
                <button
                  onClick={() => setConfirmDeleteFor(null)}
                  className="flex-1 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
                >
                  Annulla
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                onClick={() => handleBlock(ctxMenu.pubkey)}
                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors text-left"
              >
                <Icon name="ban" className="w-4 h-4 shrink-0" />
                <span>Blocca utente</span>
              </button>
              <button
                onClick={() => setConfirmDeleteFor(ctxMenu.pubkey)}
                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-left"
              >
                <Icon name="trash" className="w-4 h-4 shrink-0" />
                <span>Elimina conversazione</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}
