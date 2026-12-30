import { MessageDateSeparator } from './MessageDateSeparator'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, isValidElement } from 'react'
import { copyText } from '../../lib/clipboard'
import { formatSelectedMessagesForCopy, selectedMessagesInOrder, toggleMessageSelection } from '../../lib/chat/multiSelect'
import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { resolveDisplayName } from '../../lib/displayName'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useContactsStore } from '../../store/contactsStore'
import { useBlockStore } from '../../store/blockStore'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { pushContactList } from '../../lib/nostr/nip51Contacts'
import { pushMuteList } from '../../lib/nostr/nip51Mute'
import { pushNicknames } from '../../lib/nostr/nip51Nicknames'
import { isMessageRequest } from '../../lib/chat/messageRequests'
import { removeSessionDraft } from '../../lib/chat/drafts'
import { useFileDrop } from '../../hooks/useFileDrop'
import { useReactionStore } from '../../store/reactionStore'
import { contestoDm, reazioniNelContesto } from '../../lib/chat/contestoReazione'
import { useEphemeralTimerStore } from '../../store/ephemeralTimerStore'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useHiddenMessagesStore } from '../../store/hiddenMessagesStore'
import { usePinnedMessagesStore } from '../../store/pinnedMessagesStore'
import { activePinnedRecords, nextPinTimestamp } from '../../lib/chat/pinPolicy'
import { PinnedMessagesBar, type ResolvedPinnedMessage } from './PinnedMessagesBar'
import { nip19 } from 'nostr-tools'
import { MessageBubble } from './MessageBubble'
import { ChatMediaGalleryModal } from './ChatMediaGalleryModal'
import { ConfirmModal } from '../ui/ConfirmModal'
import { ChatSearchBar } from './ChatSearchBar'
import { CallButtons } from './CallButtons'
import { CallHistoryBubble } from './CallHistoryBubble'
import { useCallStore } from '../../store/callStore'
import { useSettingsStore } from '../../store/settingsStore'
import { getCallsByConversation, deleteCallsByConversation, subscribeCallsChanged } from '../../lib/db/database'
import { recordConversationCallsCleared } from '../../lib/calls/callHistorySync'
import type { CallRecord } from '../../lib/calls/callHistory'
import { MessageInput } from './MessageInput'
import type { FileMeta } from '../../lib/nostr/nip17'
import { saveMessage, deleteMessageById, deleteMessagesByConversation, getCurrentGroupKey, getMembersForGroup, getMessageById, getMessageByRumorId } from '../../lib/db/database'
import { revokeDecryptedMediaUrlIfUnused } from '../../lib/media/revokeIfUnused'
import { useMessageHistory } from '../../hooks/useMessageHistory'
import { usePresence } from '../../hooks/usePresence'
import { useLiveMessageIds } from '../../hooks/useLiveMessageIds'
import { MessageSkeletonList } from '../ui/Skeleton'
import { HistoryNotice } from './HistoryNotice'
import { scrollDecision, useUserScrollIntent } from '../../hooks/useUserScrollIntent'
import { VirtualHistory } from './VirtualHistory'
import { messageTime } from '../../lib/db/messageHistory'
import { createGiftWrapsAny, createControlGiftWrapsAny } from '../../lib/nostr/nip17'
import { ritrasmetti, fileMetaDi } from '../../lib/chat/ritrasmissione'
import { createGroupGiftWraps, buildAndPublishGroupEvent, encodeGroupFileContent, encodePinControl } from '../../lib/nostr/nip17Group'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useDebugStore } from '../../store/debugStore'
import { useProfile } from '../../hooks/useProfile'
import { Avatar } from '../ui/Avatar'
import { SavedMessagesAvatar } from '../ui/SavedMessagesAvatar'
import { useTranslation, type TranslationKey } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'
import { Icon } from '../ui/Icon'
import { ProfileModal } from './ProfileModal'
import { useIdentityChangeStore } from '../../store/identityChangeStore'
import { Modal } from '../ui/Modal'
import { format } from 'date-fns'
import type { NostrClient } from '../../lib/nostr/client'
import type { DecryptedMessage } from '../../types/nostr'

interface Props {
  contactPubkey: string
  nostrClient: NostrClient | null
  onBack?: () => void
  initialUnreadCount?: number
  scrollToMessageId?: string | null
  onScrollHandled?: () => void
}

// Mappa le reazioni {sender: {emoji, ts}} → {sender: emoji} per MessageBubble.
function emojiMap(entries?: Record<string, { emoji: string; ts: number }>): Record<string, string> | undefined {
  if (!entries) return undefined
  const out: Record<string, string> = {}
  for (const [sender, e] of Object.entries(entries)) out[sender] = e.emoji
  return out
}

// Durate del timer effimero (NIP-40). 0 = disattivato.
// Chiavi e non etichette: la traduzione si risolve al render, dove `t()` esiste.
const EPHEMERAL_OPTIONS: { label: TranslationKey; seconds: number }[] = [
  { label: 'chat.timer.off', seconds: 0 },
  { label: 'chat.timer.1h', seconds: 3600 },
  { label: 'chat.timer.1d', seconds: 86400 },
  { label: 'chat.timer.1w', seconds: 604800 },
]

/** Tratto in evidenza dentro una frase tradotta: si marca `[[così]]`. */
function Forte({ children }: { children: React.ReactNode }) {
  return <strong>{children}</strong>
}

// Conversazioni già aperte in questa sessione. Alla PRIMA apertura la chat si
// posiziona sul primo messaggio non-letto; ai ritorni successivi (cambi chat e
// torni) apre in fondo, sull'ultimo messaggio. Si azzera al reload della pagina.
const openedConversations = new Set<string>()
/** Distanza da un bordo della finestra a cui parte il caricamento continuo. */
const HISTORY_EDGE_PX = 400

export function ChatWindow({ contactPubkey, nostrClient, onBack, initialUnreadCount = 0, scrollToMessageId, onScrollHandled }: Props) {
  const { t } = useTranslation()
  const { publicKey, hasKey, loginMethod } = useAuthStore()
  const nip46AuthPending = useDebugStore((s) => s.nip46AuthPending)
  const addMessage=useChatStore(s=>s.addMessage)
  const upsertConversation=useChatStore(s=>s.upsertConversation)
  const removeMessage=useChatStore(s=>s.removeMessage)
  const conversations=useChatStore(s=>s.conversations)
  const { groups, addGroupMessage, upsertGroupConversation } = useGroupStore()
  const { getProfile } = useProfileStore()
  const { getNickname, setNickname } = useNicknameStore()
  const nicknames = useNicknameStore((s) => s.nicknames)
  const addContact = useContactsStore((s) => s.addContact)
  const removeContact = useContactsStore((s) => s.removeContact)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const savedContactsSet = useMemo(
    () => new Set(publicKey ? contactsByOwner[publicKey] ?? [] : []),
    [publicKey, contactsByOwner],
  )
  const isContact = savedContactsSet.has(contactPubkey)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const isBlocked = Boolean(publicKey && (blockedByOwner[publicKey] ?? []).includes(contactPubkey))
  const reactionsByRumor = useReactionStore((s) => s.byRumor)
  const ephemeralSeconds = useEphemeralTimerStore((s) => (publicKey ? s.timers[publicKey]?.[contactPubkey]?.seconds ?? 0 : 0))
  const setEphemeralTimer = useEphemeralTimerStore((s) => s.setTimer)
  const pinsMap = usePinnedMessagesStore((s) => s.pins)
  const activePinRecords = useMemo(
    () => activePinnedRecords(publicKey ? pinsMap[publicKey]?.[contactPubkey] : undefined),
    [pinsMap, publicKey, contactPubkey],
  )
  const pinnedWireIds = useMemo(
    () => new Set(activePinRecords.map((p) => p.targetId)),
    [activePinRecords],
  )
  const [resolvedPins, setResolvedPins] = useState<ResolvedPinnedMessage[]>([])
  const canPin = Boolean(nostrClient && publicKey && (hasKey || isRemoteLogin(loginMethod ?? 'generated')))
  const [sendError, setSendError] = useMessaggio()
  const [optimisticText, setOptimisticText] = useState<string | null>(null)
  // rumorId del messaggio in invio: appena compare in convMessages (da echo relay
  // o da persistAndDispatch), la bolla ottimistica si nasconde. Questo evita il
  // frame in cui spinner e messaggio reale coesistono, indipendentemente da quale
  // path vince la gara.
  const [optimisticRumorId, setOptimisticRumorId] = useState<string | null>(null)
  const [showTimerMenu, setShowTimerMenu] = useState(false)
  const [showMediaGallery, setShowMediaGallery] = useState(false)
  const [showInChatSearch, setShowInChatSearch] = useState(false)
  const [inChatSearchQuery, setInChatSearchQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false)
  const [confirmDeleteEveryone, setConfirmDeleteEveryone] = useState<DecryptedMessage | null>(null)
  const [confirmBlockAndDelete, setConfirmBlockAndDelete] = useState(false)
  useEffect(() => { setShowInChatSearch(false); setInChatSearchQuery('') }, [contactPubkey])
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')) return
        e.preventDefault()
        setShowInChatSearch(true)
        queueMicrotask(() => document.querySelector<HTMLInputElement>('[data-chat-search-input]')?.focus())
      } else if (e.key === 'Escape' && selectedIds.size > 0) {
        setSelectedIds(new Set())
        setConfirmBatchDelete(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedIds.size])
  // La videochiamata sta nel menu, non nell'header: su un telefono tre pulsanti
  // da 44px accanto ad avatar e nome lasciano al nome uno spazio irrisorio.
  const callsEnabled = useSettingsStore((s) => s.callsEnabled)
  const videoCallsEnabled = useSettingsStore((s) => s.videoCallsEnabled)
  const chatBackgroundPattern = useSettingsStore((s) => s.chatBackgroundPattern)
  const callInCorso = useCallStore((s) => s.session !== null)
  const startCall = useCallStore((s) => s.startCall)
  const callError = useCallStore((s) => s.error)
  const dismissCallError = useCallStore((s) => s.dismissError)
  const [profilePubkey, setProfilePubkey] = useState<string | null>(null)
  const timerMenuRef = useRef<HTMLDivElement>(null)
  const [editingNickname, setEditingNickname] = useState(false)
  const [nicknameInput, setNicknameInput] = useState('')
  const [replyTo, setReplyTo] = useState<DecryptedMessage | null>(null)
  const [forwardMsgs, setForwardMsgs] = useState<DecryptedMessage[]>([])
  const [forwardToast, setForwardToast] = useState(false)
  const [isAtBottom, setIsAtBottom] = useState(true)
  const [unreadBelow, setUnreadBelow] = useState(initialUnreadCount)
  const lastTrackedMsgIdRef = useRef<string | null>(null)
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current) }, [])
  const jumpAndHighlight = (id: string) => {
    utenteHaScorsoRef.current = true
    landedRef.current = true
    setHighlightedMessageId(id)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(null), 2200)
    void history.jump(id)
  }
  // Questa apertura e' la prima in sessione per questa conversazione? Deciso una
  // volta all'ingresso e tenuto in un ref, perche' il ri-ancoraggio gira piu'
  // volte mentre i messaggi arrivano e non deve cambiare bersaglio a meta'.
  const primaAperturaRef = useRef(false)
  // L'utente ha mosso la scrollbar: da li' in poi la posizione e' una sua scelta
  // e il ri-ancoraggio automatico si ferma.
  const utenteHaScorsoRef = useRef(false)
  // Una vera scroll-into-view, da noi lanciata, NON deve segnare "utente ha
  // scrollato". Su iOS Safari il browser emette eventi `scroll` su frame
  // successivi anche per scroll istantanei (momentum residuo): senza questo
  // flag, il PRIMO programmatic scroll finirebbe per disattivare ogni futuro
  // re-anchor. Set/reset dentro `performProgrammaticScroll` su due RAF per
  // coprire sia eventi sincroni (Chrome) sia async (Safari).
  const programmaticScrollInProgressRef = useRef(false)
  const programmaticScrollCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => { programmaticScrollCleanupRef.current?.() }, [])
  // Abbiamo gia' fatto il landing iniziale di questa sessione di chat? Tenerne
  // traccia per atterrare UNA volta sola: la prima con i dati disponibili, poi
  // basta. Altrimenti, ogni nuovo messaggio che cambia la boundary farebbe
  // scroll-to-unread a ripetizione (jump continui mentre l'utente legge).
  const landedRef = useRef(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const firstUnreadRef = useRef<HTMLDivElement>(null)
  const messageElRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const profile = useProfile(contactPubkey, nostrClient)

  const history=useMessageHistory(contactPubkey,publicKey,initialUnreadCount,!openedConversations.has(publicKey+':'+contactPubkey),scrollToMessageId)
  const {loading}=history
  const convMessages=history.page.messages
  const convMessageIds = useMemo(() => convMessages.map((m) => m.id), [convMessages])
  const liveAnimIds = useLiveMessageIds(contactPubkey, convMessageIds, loading)
  useEffect(() => {
    if (loading) return
    if (convMessages.length === 0) {
      lastTrackedMsgIdRef.current = null
      return
    }
    const lastId = convMessages[convMessages.length - 1].id
    const prevId = lastTrackedMsgIdRef.current
    if (prevId === null) {
      lastTrackedMsgIdRef.current = lastId
      return
    }
    if (prevId === lastId) return
    const prevIdx = convMessages.findIndex((m) => m.id === prevId)
    if (prevIdx >= 0 && prevIdx < convMessages.length - 1 && (!isAtBottom || history.page.hasNewer)) {
      const incoming = convMessages.slice(prevIdx + 1).filter((m) => !m.isOwn).length
      if (incoming > 0) setUnreadBelow((prev) => prev + incoming)
    }
    lastTrackedMsgIdRef.current = lastId
  }, [convMessages, loading, isAtBottom, history.page.hasNewer])
  const scrollRef=useRef<HTMLDivElement>(null)
  const lastScrollClientHeightRef=useRef<number | null>(null)
  const isUserScroll=useUserScrollIntent(scrollRef)
  const isSelfChat = Boolean(publicKey && contactPubkey === publicKey)
  const convSummary = conversations.find(c => c.contactPubkey === contactPubkey)
  const hasOwnMessage = Boolean(convSummary?.hasOwnMessage || convMessages.some(m => m.isOwn))
  const hasIncomingMessage = convMessages.some(m => !m.isOwn)
  const isRequest = !loading && !isBlocked && isMessageRequest({
    contactPubkey,
    myPubkey: publicKey,
    savedContacts: savedContactsSet,
    nicknames,
    hasOwnMessage,
    hasIncomingMessage,
  })
  const handleAcceptRequest = () => {
    if (!publicKey) return
    addContact(publicKey, contactPubkey)
    pushContactList(publicKey, loginMethod ?? 'generated')
  }
  const handleBlockAndDeleteRequest = async () => {
    if (!publicKey) return
    useBlockStore.getState().block(publicKey, contactPubkey)
    pushMuteList(publicKey, loginMethod ?? 'generated')
    removeSessionDraft(contactPubkey)
    useConversationPrefsStore.getState().clearManualUnread(publicKey, contactPubkey)
    await Promise.all([
      deleteMessagesByConversation(contactPubkey),
      deleteCallsByConversation(contactPubkey),
    ])
    recordConversationCallsCleared(contactPubkey)
    useChatStore.getState().deleteConversation(contactPubkey)
    onBack?.()
  }
  const verifiedByOwner = useConversationPrefsStore((s) => s.verified)
  const isContactVerified = Boolean(
    !isSelfChat && publicKey && (verifiedByOwner[publicKey] ?? []).includes(contactPubkey.toLowerCase()),
  )
  const npub = nip19.npubEncode(contactPubkey)
  const rawCambioIdentita = useIdentityChangeStore((st) => st.pending[contactPubkey]) ?? null
  const cambioIdentita = isSelfChat ? null : rawCambioIdentita
  const rawNickname = getNickname(contactPubkey)
  const nickname = isSelfChat ? undefined : rawNickname
  const effectiveName = isSelfChat ? t('chat.savedMessages.title') : resolveDisplayName(nickname, profile, contactPubkey)

  // Reset UI state locale al cambio di conversazione (il componente viene riusato,
  // non rimontato, quindi il modal di inoltro o il nick editor resterebbero aperti)
  useEffect(() => {
    setReplyTo(null)
    setForwardMsgs([])
    setSelectedIds(new Set())
    setConfirmBatchDelete(false)
    setEditingNickname(false)
    setSendError(null)
    setOptimisticText(null)
    setOptimisticRumorId(null)
    setShowTimerMenu(false)
    setShowMediaGallery(false)
    setProfilePubkey(null)
    setIsAtBottom(true)
    setUnreadBelow(initialUnreadCount)
    lastTrackedMsgIdRef.current = null
    primaAperturaRef.current = !openedConversations.has(publicKey+':'+contactPubkey)
    openedConversations.add(publicKey+':'+contactPubkey)
    utenteHaScorsoRef.current = false
    landedRef.current = false
    lastScrollClientHeightRef.current = null
  }, [contactPubkey]) // eslint-disable-line

  // Reset highlight al cambio di conversazione
  useEffect(() => {
    setHighlightedMessageId(null)
  }, [contactPubkey])

  // Wrapper per `scrollIntoView` che non inquina `utenteHaScorsoRef`. Set del flag
  // PRIMA della chiamata e reset dopo due RAF: su Safari un programmatic scroll
  // emette `scroll` events su frame successivi (momentum residuo), e un singolo
  // RAF non basta a coprirli.
  const performProgrammaticScroll = (el: HTMLElement, options?: ScrollIntoViewOptions) => {
    programmaticScrollInProgressRef.current = true
    el.scrollIntoView(options)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        programmaticScrollInProgressRef.current = false
      })
    })
  }

  // Scroll in fondo sul solo container dei messaggi: a differenza di
  // `bottomRef.scrollIntoView()`, su iOS Safari non risale mai fino al
  // visualViewport / window evitando pan spuri all'invio di un messaggio.
  const scrollToBottom = (behavior: ScrollBehavior = 'instant') => {
    const el = scrollRef.current
    if (!el) return
    programmaticScrollCleanupRef.current?.()
    programmaticScrollInProgressRef.current = true
    if (
      behavior === 'smooth' &&
      typeof el.scrollTo === 'function' &&
      el.scrollHeight - el.scrollTop - el.clientHeight > 1
    ) {
      let done = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        if (done) return
        done = true
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
        el.removeEventListener('scrollend', finish)
        el.removeEventListener('wheel', finish)
        el.removeEventListener('touchstart', finish)
        el.removeEventListener('pointerdown', finish)
        programmaticScrollInProgressRef.current = false
        programmaticScrollCleanupRef.current = null
      }
      el.addEventListener('scrollend', finish, { once: true })
      el.addEventListener('wheel', finish, { passive: true, once: true })
      el.addEventListener('touchstart', finish, { passive: true, once: true })
      el.addEventListener('pointerdown', finish, { passive: true, once: true })
      timer = setTimeout(finish, 600)
      programmaticScrollCleanupRef.current = finish
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
      let cancelled = false
      let raf1 = 0
      let raf2 = 0
      const cleanup = () => {
        if (cancelled) return
        cancelled = true
        cancelAnimationFrame(raf1)
        cancelAnimationFrame(raf2)
        programmaticScrollInProgressRef.current = false
        programmaticScrollCleanupRef.current = null
      }
      programmaticScrollCleanupRef.current = cleanup
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          if (!cancelled) {
            programmaticScrollInProgressRef.current = false
            programmaticScrollCleanupRef.current = null
          }
        })
      })
    }
  }

  const scrollToLatestOnSend = () => {
    utenteHaScorsoRef.current = true
    landedRef.current = true
    setIsAtBottom(true)
    setUnreadBelow(0)
    history.setFollowing(true)
    if (history.page.hasNewer) {
      history.navigate('latest')
    } else {
      scrollToBottom('instant')
    }
  }

  // Scroll istantaneo al caricamento iniziale:
  // - al messaggio target dalla ricerca (priorità massima, target esplicito → blocca)
  // - al primo messaggio non letto se ce ne sono
  // - altrimenti all'ultimo messaggio
  // useLayoutEffect evita il flash visivo: lo scroll avviene prima del primo paint.
  //
  // Landing AUTO-CORRETTIVO: in sessione nuova la history arriva dai relay a
  // blocchi, quindi il confine "primo non letto" (= primo dopo l'ultimo INVIATO)
  // si stabilizza solo col tempo. Ri-ancoriamo a ogni cambio di `convMessages`
  // FINCHE' lo stream non si calma; il blocco (`landedRef`) lo mette l'effetto
  // "settle" qui sotto dopo 300ms di quiete, allineato al comportamento Android
  // (ChatScreen: delay(300) prima di fissare initialScrollDone). Senza settle il
  // vecchio "atterra una volta al primo loading=false" fissava la vista su una
  // history parziale e poi restava bloccato "dove capita".
  useLayoutEffect(() => {
    if (loading) return
    // L'utente ha gia' scelto dove stare: non gli si sposta la vista sotto le mani.
    if (utenteHaScorsoRef.current) return
    // Gia' bloccato (settle raggiunto o target di ricerca): non ri-ancorare.
    if (landedRef.current) return
    if (scrollToMessageId) {
      const el = messageElRefs.current.get(scrollToMessageId)
      if (el) {
        performProgrammaticScroll(el, { behavior: 'instant', block: 'center' })
        setHighlightedMessageId(scrollToMessageId)
        onScrollHandled?.()
        landedRef.current = true // target esplicito dalla ricerca: fissa subito
        const timer = setTimeout(() => setHighlightedMessageId(null), 1800)
        return () => clearTimeout(timer)
      }
    } else if (primaAperturaRef.current && firstUnreadIndex >= 0) {
      // NIENTE landedRef qui: continua a correggere mentre la history si riempie.
      // Il separatore puo' non essere ancora montato dalla lista virtuale: in
      // quel caso NON si ripiega sul fondo (era un atterraggio sbagliato), la
      // lista ha gia' centrato il primo non letto e il prossimo giro corregge.
      if (firstUnreadRef.current) performProgrammaticScroll(firstUnreadRef.current, { behavior: 'instant', block: 'start' })
    } else if (bottomRef.current) {
      scrollToBottom('instant')
    }
  }, [loading, contactPubkey, scrollToMessageId, convMessages.length]) // eslint-disable-line

  // Settle: blocca il landing auto-correttivo dopo 300ms senza nuovi messaggi.
  // Il timer si ri-arma a ogni arrivo (dipendenza su convMessages.length): finché
  // lo stream dai relay porta roba, non fissiamo nulla; quando si calma, la vista
  // è sui non-letti corretti e da lì l'utente legge senza che gli salti sotto.
  useEffect(() => {
    if (loading || utenteHaScorsoRef.current || landedRef.current || scrollToMessageId) return
    const timer = setTimeout(() => { landedRef.current = true }, 300)
    return () => clearTimeout(timer)
  }, [loading, contactPubkey, convMessages.length, scrollToMessageId]) // eslint-disable-line

  // Scroll smooth ai nuovi messaggi e alla bolla ottimistica, solo se già in fondo.
  // Anche questo è programmatic: usa lo stesso wrapper.
  useEffect(() => {
    if (loading) return
    if (!history.page.hasNewer && (optimisticText || (isAtBottom && !(primaAperturaRef.current && firstUnreadIndex >= 0 && !utenteHaScorsoRef.current)))) {
      scrollToBottom('smooth')
    }
  }, [convMessages[convMessages.length-1]?.id, optimisticText]) // eslint-disable-line

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    // Solo gli scroll EFFETTIVAMENTE dell'utente devono segnare "congelato".
    // Se `programmaticScrollInProgressRef.current === true`, l'evento deriva da
    // un nostro scroll programmatico (o dal momentum residuo di iOS): non e' input
    // utente. Senza questo check, il PRIMO programmatic scroll disattiverebbe
    // ogni futuro re-anchor.
    //
    // Anche le correzioni della lista virtuale (altezze misurate, immagini
    // caricate) muovono lo scroll senza passare da qui: per questo conta come
    // dell'utente solo uno scroll vicino a un gesto vero (useUserScrollIntent).
    const el = e.currentTarget
    const prevHeight = lastScrollClientHeightRef.current
    lastScrollClientHeightRef.current = el.clientHeight
    if (prevHeight !== null && prevHeight !== el.clientHeight) {
      // Resize del contenitore (es. tastiera mobile): se eravamo già in fondo
      // senza pagine più recenti, accompagna il fondo invece di staccare `isAtBottom`.
      const prevFromBottom = el.scrollHeight - el.scrollTop - prevHeight
      if (!history.page.hasNewer && (isAtBottom || prevFromBottom < 80)) {
        scrollToBottom('instant')
        setIsAtBottom(true)
        setUnreadBelow(0)
        return
      }
    }
    const user = !programmaticScrollInProgressRef.current && isUserScroll()
    if (user) utenteHaScorsoRef.current = true
    const d = scrollDecision({ user, scrollTop: el.scrollTop, fromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
      bottomThreshold: 80, edge: HISTORY_EDGE_PX, loading: history.loading, hasOlder: history.page.hasOlder, hasNewer: history.page.hasNewer })
    if (d.atBottom || user || Boolean(history.focus.key) || history.page.hasNewer) {
      setIsAtBottom(d.atBottom)
    }
    if (d.following !== undefined) history.setFollowing(d.following)
    if (d.atBottom) setUnreadBelow(0)
    if (d.extend) history.extend(d.extend)
  }

  const persistAndDispatch = async (msg: DecryptedMessage) => {
    await saveMessage(msg)
    addMessage(msg)
    upsertConversation(msg)
  }

  // Scadenza NIP-40 per un nuovo messaggio in questa conversazione (undefined se il
  // timer effimero è disattivato). now + secondi.
  const computeExpiration = (): number | undefined =>
    ephemeralSeconds > 0 ? Math.floor(Date.now() / 1000) + ephemeralSeconds : undefined

  const sendToContact = async (text: string, targetPubkey: string, replyToId?: string, file?: FileMeta) => {
    if ((!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) || !nostrClient || !publicKey) return undefined
    const expiration = computeExpiration()
    const { toRecipient, toSelf, rumorId } = await createGiftWrapsAny(text, publicKey, targetPubkey, loginMethod, replyToId, file, expiration)
    await nostrClient.publishDmPair(toRecipient, toSelf, targetPubkey)
    return { event: toSelf, rumorId, expiresAt: expiration }
  }

  const [droppedFiles, setDroppedFiles] = useState<File[]>([])
  useEffect(() => { setDroppedFiles([]) }, [contactPubkey])
  const canDropFiles = Boolean((hasKey || isRemoteLogin(loginMethod ?? 'generated')) && !isBlocked)
  const { isDragging, dropHandlers } = useFileDrop({
    disabled: !canDropFiles,
    onDropFiles: (files) => setDroppedFiles((prev) => [...prev, ...files]),
  })

  const handleSend = async (text: string) => {
    if ((!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) || !nostrClient || !publicKey) return
    useConversationPrefsStore.getState().clearManualUnread(publicKey, contactPubkey)
    scrollToLatestOnSend()
    setSendError(null)
    setOptimisticText(text)
    const currentReplyTo = replyTo
    setReplyTo(null)
    const expiration = computeExpiration()
    const replyToContent = currentReplyTo
      ? (currentReplyTo.content.trim() || currentReplyTo.mediaUrl || undefined)?.slice(0, 100)
      : undefined
    let wraps: Awaited<ReturnType<typeof createGiftWrapsAny>> | undefined
    try {
      // Fase 1, crea i Gift Wrap (include la firma NIP-07 se necessario).
      // A questo punto abbiamo già il rumorId: lo settiamo PRIMA di pubblicare,
      // così il controllo di visibilità della bolla ottimistica è attivo nel
      // momento esatto in cui il relay potrebbe echeggiare l'evento.
      wraps = await createGiftWrapsAny(
        text, publicKey, contactPubkey, loginMethod ?? 'generated',
        currentReplyTo?.rumorId, undefined, expiration
      )
      setOptimisticRumorId(wraps.rumorId)

      // Fase 2, pubblica. Se il relay echeggia toSelf durante questa await,
      // onEvent → addMessage → convMessages contiene già rumorId → la bolla
      // ottimistica si nasconde automaticamente tramite il check nel JSX.
      await nostrClient.publishDmPair(wraps.toRecipient, wraps.toSelf, contactPubkey)

      // Fase 3, persiste e aggiunge allo store (se l'echo non l'ha già fatto).
      await persistAndDispatch({
        id: wraps.toSelf.id,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: text,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId: wraps.rumorId,
        replyToId: currentReplyTo?.rumorId,
        replyToContent,
        replyToIsOwn: currentReplyTo?.isOwn,
        expiresAt: expiration
      })
    } catch (e) {
      // Outbox (no message loss): la pubblicazione è fallita su TUTTI i relay
      // (publishDmPair rigetta solo in quel caso). Non scartiamo il messaggio:
      // lo persistiamo come 'failed' → resta nella conversazione con "Riprova"
      // e viene ritentato al ritorno della rete (listener 'online').
      console.error('Invio fallito:', e)
      setSendError({ chiave: 'chat.error.notSent' })
      await persistAndDispatch({
        id: wraps?.toSelf.id ?? `failed-${crypto.randomUUID()}`,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: text,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId: wraps?.rumorId,
        replyToId: currentReplyTo?.rumorId,
        replyToContent,
        replyToIsOwn: currentReplyTo?.isOwn,
        expiresAt: expiration,
        sendState: 'failed'
      })
    } finally {
      setOptimisticText(null)
      setOptimisticRumorId(null)
    }
  }

  // Ritrasmette un messaggio proprio fallito (outbox). Ricostruisce il FileMeta
  // dai campi salvati per i media (niente re-upload: il ciphertext è già online).
  // Al successo rimpiazza la copia 'failed' con quella inviata (nuovo id/rumorId).
  const retrySend = async (msg: DecryptedMessage) => {
    if ((!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) || !nostrClient || !publicKey) return
    setSendError(null)
    try {
      // Stesso percorso del reinvio automatico (ChatLayout): un messaggio gia' in
      // ritrasmissione li' non parte due volte.
      const inviato = await ritrasmetti(msg, {
        publicKey,
        loginMethod: loginMethod ?? 'generated',
        publishDmPair: (r, se, p) => nostrClient.publishDmPair(r, se, p),
        expiresAt: computeExpiration(),
      })
      if (!inviato) return
      await deleteMessageById(msg.id)
      removeMessage(msg.id)
      await persistAndDispatch(inviato)
    } catch (e) {
      console.error('Ritrasmissione fallita:', e)
      setSendError({ chiave: 'chat.error.retryFailed' })
    }
  }

  // Il reinvio automatico dei messaggi falliti sta in ChatLayout e copre TUTTE
  // le conversazioni, non solo quella aperta (vedi lib/chat/ritrasmissione.ts).

  const handleSendMedia = async (
    mediaUrl: string,
    mediaType: 'image' | 'audio' | 'video' | 'file',
    meta?: FileMeta
  ) => {
    if ((!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) || !nostrClient || !publicKey) return
    scrollToLatestOnSend()
    setSendError(null)
    const currentReplyTo = replyTo
    setReplyTo(null)
    try {
      // meta presente → rumor kind:15 (file cifrato E2E): l'URL del ciphertext è
      // il content, chiave/nonce/hash nei tag del rumor. Assente → legacy kind:14.
      const result = await sendToContact(mediaUrl, contactPubkey, currentReplyTo?.rumorId, meta)
      if (!result) return
      await persistAndDispatch({
        id: result.event.id,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: '',
        mediaUrl,
        mediaType,
        mediaKey: meta?.decryptionKey,
        mediaNonce: meta?.decryptionNonce,
        mediaHash: meta?.hash,
        mediaMime: meta?.fileType,
        mediaName: meta?.fileName,
        mediaSize: meta?.size,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId: result.rumorId,
        replyToId: currentReplyTo?.rumorId,
        replyToContent: currentReplyTo
          ? (currentReplyTo.content.trim() || currentReplyTo.mediaUrl || undefined)?.slice(0, 100)
          : undefined,
        replyToIsOwn: currentReplyTo?.isOwn,
        expiresAt: result.expiresAt
      })
    } catch (e) {
      // Outbox: media non perso. Il ciphertext è già caricato (mediaUrl) e i
      // campi di decifratura sono nel messaggio → il retry ripubblica solo il
      // rumor kind:15, senza re-upload.
      console.error('Invio media fallito:', e)
      setSendError({ chiave: 'chat.error.mediaNotSent' })
      await persistAndDispatch({
        id: `failed-${crypto.randomUUID()}`,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content: '',
        mediaUrl,
        mediaType,
        mediaKey: meta?.decryptionKey,
        mediaNonce: meta?.decryptionNonce,
        mediaHash: meta?.hash,
        mediaMime: meta?.fileType,
        mediaName: meta?.fileName,
        mediaSize: meta?.size,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        replyToId: currentReplyTo?.rumorId,
        sendState: 'failed',
      })
    }
  }

  // Invio posizione: il content è già l'etichetta + geo: URI (troncato alla
  // precisione scelta nel modale). Viaggia come un NORMALE messaggio DM, niente tag
  // ["g", ...]: su Flectos quel tag instrada i messaggi di GRUPPO (unwrapGiftWrap lo
  // legge come groupId), quindi il destinatario scambierebbe la posizione per un
  // messaggio di gruppo e non comparirebbe nella conversazione. Il rilevamento lato
  // ricezione avviene sul geo: URI nel content (vedi MessageBubble/LocationCard).
  const handleSendLocation = async (content: string) => {
    if ((!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) || !nostrClient || !publicKey) return
    scrollToLatestOnSend()
    setSendError(null)
    const expiration = computeExpiration()
    let wraps: Awaited<ReturnType<typeof createGiftWrapsAny>> | undefined
    try {
      wraps = await createGiftWrapsAny(
        content, publicKey, contactPubkey, loginMethod ?? 'generated',
        undefined, undefined, expiration
      )
      await nostrClient.publishDmPair(wraps.toRecipient, wraps.toSelf, contactPubkey)
      await persistAndDispatch({
        id: wraps.toSelf.id,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId: wraps.rumorId,
        expiresAt: expiration,
      })
    } catch (e) {
      setSendError({ chiave: 'chat.error.locationFailed' })
      console.error('Invio posizione fallito:', e)
      await persistAndDispatch({
        id: wraps?.toSelf.id ?? `failed-${crypto.randomUUID()}`,
        conversationId: contactPubkey,
        senderPubkey: publicKey,
        content,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId: wraps?.rumorId,
        expiresAt: expiration,
        sendState: 'failed',
      })
    }
  }

  const handleDeleteMessage = async (id: string) => {
    // Tombstone PRIMA della cancellazione: vedi hiddenMessagesStore. Valeva anche
    // qui, da prima dei gruppi, il messaggio tornava al reload. Si nasconde anche
    // il rumorId: nella 1:1 oggi coincide col percorso per id, ma l'invariante e'
    // "nascondi tutti gli id sotto cui questo messaggio puo' essere risalvato".
    const target = convMessages.find(x => x.id === id)
    if (publicKey) {
      const hide = useHiddenMessagesStore.getState().hide
      hide(publicKey, id)
      if (target?.rumorId && target.rumorId !== id) hide(publicKey, target.rumorId)
    }
    if (target?.mediaUrl) revokeDecryptedMediaUrlIfUnused(target.mediaUrl, new Set([id]))
    await deleteMessageById(id)
    removeMessage(id)
  }

  // Reazione (kind:7 wrappato): invia l'emoji e aggiorna subito la UI locale.
  const handleReact = async (message: DecryptedMessage, emoji: string) => {
    if (!nostrClient || !publicKey || !message.rumorId) return
    try {
      const { toRecipient, toSelf } = await createControlGiftWrapsAny({
        kind: 7,
        content: emoji,
        extraTags: [['e', message.rumorId]],
        senderPubkey: publicKey,
        recipientPubkeyHex: contactPubkey,
        loginMethod: loginMethod ?? 'generated',
      })
      // FL-23: reazione locale, contesto = questa conversazione (l'altra persona).
      useReactionStore.getState().setReaction(message.rumorId, publicKey, emoji, Math.floor(Date.now() / 1000), contestoDm(contactPubkey))
      await nostrClient.publishDmPair(toRecipient, toSelf, contactPubkey)
    } catch (e) {
      console.error('Reazione fallita:', e)
    }
  }

  // Elimina per tutti (kind:5 wrappato, NIP-09). Best-effort: richiede al peer di
  // cancellare la sua copia. Rimuove subito la copia locale + tombstone.
  const handleDeleteForEveryone = async (message: DecryptedMessage) => {
    if (!nostrClient || !publicKey || !message.rumorId) return
    try {
      const { toRecipient, toSelf } = await createControlGiftWrapsAny({
        kind: 5,
        content: '',
        extraTags: [['e', message.rumorId]],
        senderPubkey: publicKey,
        recipientPubkeyHex: contactPubkey,
        loginMethod: loginMethod ?? 'generated',
      })
      useDeletedMessagesStore.getState().markDeleted(publicKey, message.rumorId, publicKey)
      if (message.mediaUrl) revokeDecryptedMediaUrlIfUnused(message.mediaUrl, new Set([message.id]))
      await deleteMessageById(message.id)
      removeMessage(message.id)
      await nostrClient.publishDmPair(toRecipient, toSelf, contactPubkey)
    } catch (e) {
      console.error('Elimina per tutti fallito:', e)
    }
  }

  const handleTogglePin = async (targetRumorId: string) => {
    if (!nostrClient || !publicKey || !targetRumorId || (!hasKey && !isRemoteLogin(loginMethod ?? 'generated'))) return
    const existing = usePinnedMessagesStore.getState().getEntry(publicKey, contactPubkey, targetRumorId)
    const nextPinned = !(existing?.pinned === true)
    const ts = nextPinTimestamp(existing)
    usePinnedMessagesStore.getState().applyPin(publicKey, contactPubkey, targetRumorId, nextPinned, ts, publicKey)
    try {
      const { toRecipient, toSelf } = await createGiftWrapsAny(
        encodePinControl(targetRumorId, nextPinned),
        publicKey,
        contactPubkey,
        loginMethod ?? 'generated',
        undefined,
        undefined,
        undefined,
        ts,
      )
      await nostrClient.publishDmPair(toRecipient, toSelf, contactPubkey)
    } catch (e) {
      console.error('Pin update failed:', e)
    }
  }

  // Imposta il timer effimero della conversazione e lo comunica al peer con un
  // rumor di controllo (type:"ephemeral_timer"). Vedi docs/wire-format.md.
  const handleSetEphemeralTimer = async (seconds: number) => {
    if (!publicKey) return
    setEphemeralTimer(publicKey, contactPubkey, seconds, Math.floor(Date.now() / 1000))
    if (!nostrClient) return
    try {
      const { toRecipient, toSelf } = await createControlGiftWrapsAny({
        kind: 14,
        content: JSON.stringify({ type: 'ephemeral_timer', seconds }),
        extraTags: [],
        senderPubkey: publicKey,
        recipientPubkeyHex: contactPubkey,
        loginMethod: loginMethod ?? 'generated',
      })
      await nostrClient.publishDmPair(toRecipient, toSelf, contactPubkey)
    } catch (e) {
      console.error('Invio timer effimero fallito:', e)
    }
  }

  const handleForward = (msg: DecryptedMessage) => {
    setForwardMsgs([msg])
  }

  const handleSetReplyTo = (message: DecryptedMessage) => {
    setReplyTo(message)
  }

  /**
   * Inoltro verso un GRUPPO. Il messaggio (testo o allegato cifrato) riparte da
   * zero come messaggio nuovo di quel gruppo: niente citazione, niente riferimento
   * a chi ce l'aveva mandato.
   */
  const handleSendForwardToGroup = async (targetGroupId: string) => {
    if (forwardMsgs.length === 0 || !nostrClient || !publicKey) return
    const target = groups.find(g => g.groupId === targetGroupId)
    if (!target || target.unconfirmed || target.removed) return
    try {
      const members = target.groupType === 'small' ? await getMembersForGroup(targetGroupId) : []
      const key = target.groupType === 'small' ? null : (await getCurrentGroupKey(targetGroupId))
      if (target.groupType !== 'small' && !key) throw new Error('Nessuna group key disponibile')
      for (const msgToForward of forwardMsgs) {
        const now = Math.floor(Date.now() / 1000)
        const isMedia = Boolean(msgToForward.mediaUrl)
        const meta = isMedia ? fileMetaDi(msgToForward) : undefined
        const mediaFields: Partial<DecryptedMessage> = isMedia
          ? {
              mediaUrl: msgToForward.mediaUrl,
              mediaType: msgToForward.mediaType ?? 'file',
              mediaKey: meta?.decryptionKey,
              mediaNonce: meta?.decryptionNonce,
              mediaHash: meta?.hash,
              mediaMime: meta?.fileType,
              mediaName: meta?.fileName,
              mediaSize: meta?.size,
            }
          : {}
        const payload = isMedia ? msgToForward.mediaUrl! : msgToForward.content
        const storedContent = isMedia ? '' : msgToForward.content
        if (target.groupType === 'small') {
          const { wraps, rumorId } = await createGroupGiftWraps(
            payload, targetGroupId, members.map(m => m.pubkey), publicKey, loginMethod, undefined, meta
          )
          const msg: DecryptedMessage = {
            id: rumorId,
            conversationId: targetGroupId,
            groupId: targetGroupId,
            senderPubkey: publicKey,
            content: storedContent,
            ...mediaFields,
            createdAt: now,
            isOwn: true,
            rumorId
          }
          await saveMessage(msg)
          addGroupMessage(msg)
          upsertGroupConversation(msg)
          await Promise.all(wraps.map(w => nostrClient.publish(w)))
        } else {
          if (isMedia && !meta) throw new Error(t('chat.error.mediaNotEncrypted'))
          const eventPayload = isMedia && meta ? encodeGroupFileContent(msgToForward.mediaUrl!, meta) : msgToForward.content
          const event = await buildAndPublishGroupEvent(
            eventPayload, targetGroupId, key!.keyHex, loginMethod, key!.keyVersion
          )
          const msg: DecryptedMessage = {
            id: event.id ?? `fwd-${crypto.randomUUID()}`,
            conversationId: targetGroupId,
            groupId: targetGroupId,
            senderPubkey: publicKey,
            content: storedContent,
            ...mediaFields,
            createdAt: now,
            isOwn: true
          }
          await saveMessage(msg)
          addGroupMessage(msg)
          upsertGroupConversation(msg)
          await nostrClient.publishGroupEvent(event as any)  // eslint-disable-line @typescript-eslint/no-explicit-any
        }
      }
      setForwardMsgs([])
      setSelectedIds(new Set())
      setConfirmBatchDelete(false)
      setForwardToast(true)
      setTimeout(() => setForwardToast(false), 2500)
    } catch (e) {
      console.error('Inoltro a gruppo fallito:', e)
    }
  }

  const handleSendForward = async (targetPubkey: string) => {
    if (forwardMsgs.length === 0 || !nostrClient || !publicKey) return
    try {
      for (const msgToForward of forwardMsgs) {
        const isMedia = Boolean(msgToForward.mediaUrl)
        const meta = isMedia ? fileMetaDi(msgToForward) : undefined
        const mediaFields: Partial<DecryptedMessage> = isMedia
          ? {
              mediaUrl: msgToForward.mediaUrl,
              mediaType: msgToForward.mediaType ?? 'file',
              mediaKey: meta?.decryptionKey,
              mediaNonce: meta?.decryptionNonce,
              mediaHash: meta?.hash,
              mediaMime: meta?.fileType,
              mediaName: meta?.fileName,
              mediaSize: meta?.size,
            }
          : {}
        const payload = isMedia ? msgToForward.mediaUrl! : msgToForward.content
        const storedContent = isMedia ? '' : msgToForward.content
        const result = await sendToContact(payload, targetPubkey, undefined, meta)
        if (!result) continue
        const msg: DecryptedMessage = {
          id: result.event.id,
          conversationId: targetPubkey,
          senderPubkey: publicKey,
          content: storedContent,
          ...mediaFields,
          createdAt: Math.floor(Date.now() / 1000),
          isOwn: true,
          rumorId: result.rumorId
        }
        await saveMessage(msg)
        addMessage(msg)
        upsertConversation(msg)
      }
      setForwardMsgs([])
      setSelectedIds(new Set())
      setConfirmBatchDelete(false)
      setForwardToast(true)
      setTimeout(() => setForwardToast(false), 2500)
    } catch (e) {
      console.error('Inoltro fallito:', e)
    }
  }

  const replyToSenderLabel = replyTo
    ? (replyTo.isOwn ? t('chat.you') : effectiveName)
    : null

  const saveNickname = () => {
    setNickname(contactPubkey, nicknameInput)
    setEditingNickname(false)
    if (publicKey) pushNicknames(publicKey, loginMethod ?? 'generated')
  }

  const startEditNickname = () => {
    setNicknameInput(nickname ?? '')
    setEditingNickname(true)
  }

  // Confine "non letti": subito dopo il tuo ultimo messaggio inviato (vedi helper).
  const firstUnreadIndex=history.boundary?.lastOwnId || initialUnreadCount>0
    ? convMessages.findIndex(m=>m.id===history.boundary?.firstUnreadId) : -1
  const unreadShown=history.boundary?.unreadCount ?? initialUnreadCount

  // Purge dei messaggi effimeri scaduti (NIP-40) da DB e store. Gira al mount, ad
  // ogni cambio di convMessages e ogni 30s (per le scadenze che maturano a chat aperta).
  useEffect(() => {
    const purge = () => {
      const now = Math.floor(Date.now() / 1000)
      for (const m of convMessages) {
        if (m.expiresAt && m.expiresAt <= now) {
          if (m.mediaUrl) revokeDecryptedMediaUrlIfUnused(m.mediaUrl, new Set([m.id]))
          deleteMessageById(m.id).catch(() => {})
          removeMessage(m.id)
        }
      }
    }
    purge()
    const iv = setInterval(purge, 30000)
    return () => clearInterval(iv)
  }, [convMessages]) // eslint-disable-line

  // Storico chiamate della conversazione. Si ricarica quando una chiamata si
  // chiude o quando arriva una modifica da sync NIP-78 / traccia offline / restore.
  const [calls, setCalls] = useState<CallRecord[]>([])
  const scrollBtnPresence = usePresence(!isAtBottom && !loading && (convMessages.length > 0 || calls.length > 0), 130)
  const callEndedNotice = useCallStore((s) => s.endedNotice)
  useEffect(() => {
    let annullato = false
    const reload = () => {
      getCallsByConversation(contactPubkey)
        .then((rows) => { if (!annullato) setCalls(rows) })
        .catch(() => { if (!annullato) setCalls([]) })
    }
    reload()
    const unsub = subscribeCallsChanged(reload)
    return () => {
      annullato = true
      unsub()
    }
  }, [contactPubkey, callEndedNotice])

  useEffect(() => {
    if (!showTimerMenu) return
    const handler = (e: MouseEvent) => {
      if (timerMenuRef.current && !timerMenuRef.current.contains(e.target as Node)) setShowTimerMenu(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showTimerMenu])

  useEffect(() => {
    let cancelled = false
    if (!publicKey || activePinRecords.length === 0) {
      setResolvedPins([])
      return
    }
    const nowSecNow = Math.floor(Date.now() / 1000)
    const { isHidden } = useHiddenMessagesStore.getState()
    void (async () => {
      const out: ResolvedPinnedMessage[] = []
      for (const rec of activePinRecords) {
        let found = convMessages.find(
          (m) => m.rumorId === rec.targetId || m.id === rec.targetId,
        )
        if (!found) {
          found = (await getMessageByRumorId(rec.targetId, contactPubkey)) ?? (await getMessageById(rec.targetId))
        }
        if (!found || found.conversationId !== contactPubkey) continue
        if (found.expiresAt && found.expiresAt <= nowSecNow) continue
        if (isHidden(publicKey, found.id) || (found.rumorId && isHidden(publicKey, found.rumorId))) continue
        out.push({
          wireId: rec.targetId,
          message: found,
          senderLabel: found.isOwn ? t('chat.you') : (isSelfChat ? undefined : effectiveName),
        })
      }
      if (!cancelled) setResolvedPins(out)
    })()
    return () => { cancelled = true }
  }, [activePinRecords, convMessages, contactPubkey, publicKey, isSelfChat, effectiveName, t])

  const messageNodes: React.ReactNode[] = []
  let lastDateKey: string | null = null
  let prevMsg: (typeof convMessages)[number] | null = null // per il raggruppamento visivo
  const nowSec = Math.floor(Date.now() / 1000)

  // Chiamate in linea: `calls` è già ordinato per startedAt, quindi basta un
  // cursore che avanza insieme ai messaggi invece di ricostruire e riordinare
  // un'unica lista mista a ogni render.
  let callCursor = 0
  function pushCallsUpTo(ts: number): boolean {
    let pushed = false
    while (callCursor < calls.length && calls[callCursor].startedAt <= ts) {
      const rec = calls[callCursor]
      const canCallBack = callsEnabled && !callInCorso && !isSelfChat
      const mediaType = rec.media === 'video' && videoCallsEnabled ? 'video' : 'voice'
      messageNodes.push(
        <CallHistoryBubble
          key={`call-${rec.callId}`}
          call={rec}
          onCallBack={canCallBack ? () => void startCall(contactPubkey, mediaType) : undefined}
        />,
      )
      callCursor++
      pushed = true
    }
    return pushed
  }

  const selectedMessages = selectedMessagesInOrder(convMessages, selectedIds)
  const selectionMode = selectedIds.size > 0
  const clearSelection = () => {
    setSelectedIds(new Set())
    setConfirmBatchDelete(false)
  }
  const handleCopySelected = () => {
    const text = formatSelectedMessagesForCopy(convMessages, selectedIds)
    if (text) void copyText(text)
    clearSelection()
  }
  const handleForwardSelected = () => {
    const forwardable = selectedMessages.filter((m) => Boolean(m.content || m.mediaUrl))
    if (forwardable.length > 0) setForwardMsgs(forwardable)
  }
  const handleDeleteSelected = async () => {
    for (const m of selectedMessages) {
      await handleDeleteMessage(m.id)
    }
    clearSelection()
  }

  for (let i = 0; i < convMessages.length; i++) {
    const msg = convMessages[i]
    let brokeGroup = false
    // Messaggi effimeri (NIP-40) già scaduti: non renderizzarli (il purge in DB
    // avviene nell'effetto dedicato).
    if (msg.expiresAt && msg.expiresAt <= nowSec) continue
    const dateKey = format(messageTime(msg) * 1000, 'yyyy-MM-dd')
    if (dateKey !== lastDateKey) {
      lastDateKey = dateKey
      brokeGroup = true
      messageNodes.push(<MessageDateSeparator key={`date-${dateKey}`} timestamp={msg.createdAt} />)
    }
    if (i === firstUnreadIndex) {
      brokeGroup = true
      messageNodes.push(
        <div
          key="unread-separator"
          ref={firstUnreadRef}
          className="flex items-center gap-3 my-2 scroll-mt-4"
        >
          <div className="flex-1 h-px bg-purple-200 dark:bg-purple-900/60" />
          <span className="text-xs font-medium text-purple-500 dark:text-purple-400 whitespace-nowrap">
            {t('chat.unread.label', { count: unreadShown })}
          </span>
          <div className="flex-1 h-px bg-purple-200 dark:bg-purple-900/60" />
        </div>
      )
    }
    // Una riga di chiamata inserita fra due messaggi spezza il raggruppamento
    // visivo: senza, la bolla successiva resterebbe attaccata alla precedente
    // con una chiamata in mezzo.
    if (pushCallsUpTo(msg.createdAt)) brokeGroup = true
    // Raggruppa messaggi consecutivi dello stesso mittente entro 5' (spaziatura
    // ridotta + angolo top squadrato nella bolla). L'orario resta su OGNI messaggio.
    const grouped = !brokeGroup && prevMsg != null && prevMsg.isOwn === msg.isOwn && (msg.createdAt - prevMsg.createdAt) < 300
    messageNodes.push(
      <div
        key={msg.id}
        ref={(el) => {
          if (el) messageElRefs.current.set(msg.id, el)
          else messageElRefs.current.delete(msg.id)
        }}
        className={`rounded-xl -mx-1 px-1 transition-[background-color,box-shadow] duration-500 ${grouped ? 'mt-0.5' : 'mt-2'} ${
          highlightedMessageId === msg.id
            ? 'bg-purple-100/90 dark:bg-purple-500/20 ring-1 ring-primary/25 dark:ring-purple-400/30'
            : ''
        }`}
      >
        <MessageBubble
          grouped={grouped}
          animateEnter={liveAnimIds.has(msg.id)}
          highlightQuery={showInChatSearch ? inChatSearchQuery : undefined}
          message={msg}
          replyToSenderLabel={
            msg.replyToContent != null && msg.replyToIsOwn != null
              ? (msg.replyToIsOwn ? t('chat.you') : effectiveName)
              : undefined
          }
          // FL-23: si mostrano solo le reazioni di QUESTA conversazione.
          reactions={msg.rumorId ? emojiMap(reazioniNelContesto(reactionsByRumor[msg.rumorId], contestoDm(contactPubkey))) : undefined}
          myPubkey={publicKey ?? undefined}
          selectionMode={selectionMode}
          isSelected={selectedIds.has(msg.id)}
          onToggleSelect={() => setSelectedIds((prev) => toggleMessageSelection(prev, msg.id))}
          onStartSelect={() => { setConfirmBatchDelete(false); setSelectedIds(new Set([msg.id])) }}
          onForward={handleForward}
          onDelete={handleDeleteMessage}
          onOpenReply={msg.replyToId ? () => jumpAndHighlight(msg.replyToId!) : undefined}
          onReply={handleSetReplyTo}
          onReact={msg.rumorId ? (emoji) => handleReact(msg, emoji) : undefined}
          isPinned={Boolean(msg.rumorId && pinnedWireIds.has(msg.rumorId))}
          onTogglePin={canPin && msg.rumorId ? () => void handleTogglePin(msg.rumorId!) : undefined}
          onDeleteForEveryone={msg.isOwn && msg.rumorId ? () => setConfirmDeleteEveryone(msg) : undefined}
          onRetry={msg.isOwn && msg.sendState === 'failed' ? () => retrySend(msg) : undefined}
        />
      </div>
    )
    prevMsg = msg
  }
  // Chiamate più recenti dell'ultimo messaggio (o conversazione fatta di sole
  // chiamate): senza questa riga sparirebbero dalla cronologia.
  pushCallsUpTo(Infinity)

  return (
    <div {...dropHandlers} className="relative flex flex-col flex-1 min-h-0">
      {isDragging && (
        <div className="motion-backdrop-in absolute inset-0 z-30 flex items-center justify-center bg-primary/10 dark:bg-primary/20 backdrop-blur-[2px] border-2 border-dashed border-primary rounded-lg m-2 pointer-events-none">
          <div className="motion-pop-in inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-amoled-surface border border-obsidian-line dark:border-purple-500/30 shadow-modal-light dark:shadow-modal-dark text-sm font-medium text-primary dark:text-purple-300">
            <Icon name="clip" className="w-5 h-5" />
            <span>{t('chat.drop.hint')}</span>
          </div>
        </div>
      )}

      {/* Header */}
      {selectionMode ? (
        <div className="motion-banner-in px-3 py-2.5 border-b border-gray-200 dark:border-amoled-border bg-primary/5 dark:bg-purple-950/30 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={clearSelection}
            aria-label={t('chat.selection.clear')}
            title={t('chat.selection.clear')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-amoled-elevated transition-colors shrink-0"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
          <span className="flex-1 min-w-0 text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
            {t('chat.selection.count', { count: selectedIds.size })}
          </span>
          {confirmBatchDelete ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="hidden sm:inline text-xs text-gray-600 dark:text-gray-300 mr-1">
                {t('chat.selection.deleteConfirm', { count: selectedIds.size })}
              </span>
              <button
                type="button"
                onClick={() => void handleDeleteSelected()}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-500 text-white hover:bg-red-600 transition-colors"
              >
                {t('chat.bubble.delete')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(false)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-200 dark:bg-amoled-elevated text-gray-700 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-amoled-muted transition-colors"
              >
                {t('chat.bubble.cancel')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleCopySelected}
                aria-label={t('chat.selection.copy')}
                title={t('chat.selection.copy')}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-700 dark:text-gray-200 hover:bg-gray-200/70 dark:hover:bg-amoled-elevated transition-colors"
              >
                <Icon name="copy" className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleForwardSelected}
                aria-label={t('chat.selection.forward')}
                title={t('chat.selection.forward')}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-700 dark:text-gray-200 hover:bg-gray-200/70 dark:hover:bg-amoled-elevated transition-colors"
              >
                <Icon name="forward" className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(true)}
                aria-label={t('chat.selection.delete')}
                title={t('chat.selection.delete')}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
              >
                <Icon name="trash" className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      ) : (
      <div className="px-4 py-3 border-b border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface flex items-center gap-3 shrink-0">
        {onBack && (
          <button
            onClick={onBack}
            className="md:hidden w-8 h-8 touch:w-11 touch:h-11 rounded-lg text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors shrink-0"
            aria-label={t('chat.backToList')}
          >
            <Icon name="back" className="w-5 h-5" />
          </button>
        )}
        {isSelfChat ? (
          <SavedMessagesAvatar size="md" />
        ) : (
          <Avatar
            pubkey={contactPubkey}
            picture={profile?.picture}
            name={profile?.display_name ?? profile?.name}
            size="md"
            onClick={() => setProfilePubkey(contactPubkey)}
          />
        )}
        <div className="flex-1 min-w-0">
          {editingNickname ? (
            <input
              autoFocus
              value={nicknameInput}
              onChange={e => setNicknameInput(e.target.value)}
              onBlur={saveNickname}
              onKeyDown={e => {
                if (e.key === 'Enter') saveNickname()
                if (e.key === 'Escape') setEditingNickname(false)
              }}
              placeholder={profile?.display_name || profile?.name || t('chat.nickname.placeholder')}
              className="text-base font-semibold bg-transparent border-b border-purple-400 outline-none text-gray-900 dark:text-gray-100 w-full"
            />
          ) : (
            /* La matita accanto al nome era `opacity-0 group-hover`: su un
               telefono l'hover non esiste, quindi era un comando invisibile e
               di fatto irraggiungibile. Ora "Imposta soprannome" sta nel menu,
               dove si tocca. */
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate flex items-center gap-1.5">
              <span className="truncate">{effectiveName}</span>
              {/* Il profilo di questo contatto e' cambiato e l'utente non l'ha
                  ancora visto. Il segnale sta QUI e non solo dentro il profilo,
                  perche' un avviso che si vede solo aprendo una schermata che
                  nessuno apre non e' un avviso. Portare al profilo e' l'azione
                  giusta: li' c'e' cosa e' cambiato, e il numero di sicurezza per
                  verificarlo. */}
              {cambioIdentita && (
                <button
                  type="button"
                  onClick={() => setProfilePubkey(contactPubkey)}
                  title={t('chat.profile.changed.title')}
                  aria-label={t('chat.profile.changed')}
                  className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full
                    bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 text-[11px] font-bold"
                >
                  !
                </button>
              )}
              {isContactVerified && (
                <button
                  type="button"
                  onClick={() => setProfilePubkey(contactPubkey)}
                  title={t('chat.profileModal.verifiedBadge')}
                  aria-label={t('chat.profileModal.verifiedBadge')}
                  className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold"
                >
                  <Icon name="check" className="w-3 h-3" />
                </button>
              )}
            </p>
          )}
          {isSelfChat ? (
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
              {t('chat.savedMessages.subtitle')}
            </p>
          ) : profile?.nip05 ? (
            <p className="text-xs truncate flex items-center gap-1">
              <span
                className={
                  profile.nip05Verified === true
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : profile.nip05Verified === false
                    ? 'text-gray-500 dark:text-gray-400 line-through'
                    : 'text-gray-500 dark:text-gray-400'
                }
                title={
                  profile.nip05Verified === true
                    ? t('chat.nip05.verified')
                    : profile.nip05Verified === false
                      ? t('chat.nip05.notVerifiable')
                      : t('chat.nip05.checking')
                }
              >
                {profile.nip05.replace(/^_@/, '')}
              </span>
              {profile.nip05Verified === true && (
                <span className="text-emerald-600 dark:text-emerald-400 inline-flex" aria-label={t('chat.nip05.verifiedShort')}>
                  <Icon name="check" className="w-3.5 h-3.5" />
                </span>
              )}
              {profile.nip05Verified === false && (
                <span className="text-gray-500 dark:text-gray-400" aria-label={t('chat.nip05.notVerifiedShort')}>·</span>
              )}
              {profile.nip05Verified !== true && profile.nip05Verified !== false && (
                <span className="text-gray-500 dark:text-gray-400 animate-pulse" aria-label={t('chat.nip05.checkingShort')}>…</span>
              )}
            </p>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate font-mono">{npub.slice(0, 20)}…</p>
          )}
        </div>
        {/* Nell'header restano le azioni FREQUENTI: chiamare e videochiamare.
            Rubrica, soprannome e messaggi effimeri sono occasionali e stanno nel
            menu. Prima erano sei bersagli in fila accanto ad avatar e nome, su
            un telefono, troppi per centrarne uno al primo tentativo. */}
        {!isSelfChat && <CallButtons peerPubkey={contactPubkey} />}
        <div ref={timerMenuRef} className="relative shrink-0">
          <button
            onClick={() => setShowTimerMenu(v => !v)}
            title={t('chat.moreActions')}
            aria-label={t('chat.moreActions')}
            aria-expanded={showTimerMenu}
            aria-haspopup="menu"
            className={`w-11 h-11 rounded-lg flex items-center justify-center transition-colors ${
              ephemeralSeconds > 0
                ? 'text-primary dark:text-purple-300 bg-primary/10 dark:bg-purple-500/15'
                : 'text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-amoled-elevated'
            }`}
          >
            <Icon name="dots" className="w-5 h-5" />
          </button>
          {showTimerMenu && (
            <div
              role="menu"
              className="motion-popover-in origin-top-right absolute right-0 mt-1 z-50 bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1 min-w-[220px]"
            >
              <button
                role="menuitem"
                onClick={() => { setShowTimerMenu(false); setShowInChatSearch(true) }}
                className="w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors"
              >
                <Icon name="search" className="w-4 h-4 shrink-0 text-gray-400" />
                {t('chat.searchInChat')}
              </button>

              <button
                role="menuitem"
                onClick={() => { setShowTimerMenu(false); setShowMediaGallery(true) }}
                className="w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors"
              >
                <Icon name="image" className="w-4 h-4 shrink-0 text-gray-400" />
                {t('chat.gallery.title')}
              </button>

              {!isSelfChat && (
                <>
                  <button
                    role="menuitem"
                    onClick={() => {
                      setShowTimerMenu(false)
                      if (!publicKey) return
                      if (isContact) removeContact(publicKey, contactPubkey)
                      else addContact(publicKey, contactPubkey)
                      pushContactList(publicKey, loginMethod ?? 'generated')
                    }}
                    className="w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors"
                  >
                    <Icon name="star" className={`w-4 h-4 shrink-0 ${isContact ? 'text-amber-400 fill-current' : 'text-gray-400'}`} />
                    {t(isContact ? 'chat.contact.remove' : 'chat.contact.save')}
                  </button>

                  {videoCallsEnabled && callsEnabled && (
                    <button
                      role="menuitem"
                      disabled={callInCorso}
                      onClick={() => { setShowTimerMenu(false); void startCall(contactPubkey, 'video') }}
                      className="w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors disabled:opacity-50"
                    >
                      <Icon name="video" className="w-4 h-4 shrink-0 text-gray-400" />
                      {t('chat.videoCall')}
                    </button>
                  )}

                  <button
                    role="menuitem"
                    onClick={() => { setShowTimerMenu(false); startEditNickname() }}
                    className="w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors"
                  >
                    <Icon name="edit" className="w-4 h-4 shrink-0 text-gray-400" />
                    {t('chat.nickname.set')}
                  </button>
                </>
              )}

              <p className={`px-3 pt-2 pb-1 text-xs text-gray-500 dark:text-gray-400 ${!isSelfChat ? 'border-t border-gray-100 dark:border-amoled-border mt-1' : ''}`}>
                {t('chat.timer.title')}
              </p>
              {EPHEMERAL_OPTIONS.map(opt => (
                <button
                  key={opt.seconds}
                  role="menuitem"
                  onClick={() => { handleSetEphemeralTimer(opt.seconds); setShowTimerMenu(false) }}
                  className={`w-full flex items-center gap-2.5 text-left px-3 min-h-[44px] text-sm transition-colors hover:bg-gray-50 dark:hover:bg-amoled-muted ${
                    ephemeralSeconds === opt.seconds ? 'text-primary dark:text-purple-300 font-medium' : 'text-gray-700 dark:text-gray-200'
                  }`}
                >
                  <Icon
                    name="check"
                    className={`w-4 h-4 shrink-0 ${ephemeralSeconds === opt.seconds ? '' : 'opacity-0'}`}
                  />
                  {t(opt.label)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

      <PinnedMessagesBar
        messages={resolvedPins}
        onJump={jumpAndHighlight}
        onUnpin={canPin ? (wireId) => void handleTogglePin(wireId) : undefined}
      />

      {isRequest && (
        <div
          role="region"
          aria-label={t('chat.requests.chatTitle')}
          className="shrink-0 mx-4 mt-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3"
        >
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
              {t('chat.requests.chatTitle')}
            </p>
            <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5 leading-relaxed">
              {t('chat.requests.chatBody')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAcceptRequest}
              className="px-3 py-1.5 touch:min-h-[40px] rounded-lg bg-primary text-white text-xs font-semibold hover:brightness-110 transition"
            >
              {t('chat.requests.accept')}
            </button>
            <button
              type="button"
              onClick={() => setConfirmBlockAndDelete(true)}
              className="px-3 py-1.5 touch:min-h-[40px] rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium transition"
            >
              {t('chat.requests.blockAndDelete')}
            </button>
          </div>
        </div>
      )}

      {showInChatSearch && (
        <ChatSearchBar
          conversationId={contactPubkey}
          onJumpToMessage={jumpAndHighlight}
          onQueryChange={setInChatSearchQuery}
          onClose={() => { setShowInChatSearch(false); setInChatSearchQuery('') }}
        />
      )}

      <HistoryNotice page={history.page} error={history.error} onRetry={history.retry} />
      {/* Area messaggi, wrapper relativo per posizionare il bottone scroll-in-fondo */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={`absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-x-none px-4 pt-4 bg-gray-50 dark:bg-amoled-bg ${
            chatBackgroundPattern ? 'chat-canvas-pattern' : ''
          }`}
          // La lista è già virtualizzata da VirtualHistory (non usiamo più
          // `content-visibility: auto` sulle bolle). Evitiamo `contain: layout`
          // direttamente sullo scroll container perché su Gecko/WebKit può
          // interferire con il calcolo dello scrollable overflow / `scrollHeight`
          // tagliando l'ultimo messaggio sopra il composer.
          style={{ overflowAnchor: 'none' }}
        >
          {loading ? (
            <div role="status" className="h-full">
              <MessageSkeletonList />
              <span className="sr-only">{t('chat.loadingMessages')}</span>
            </div>
          ) : convMessages.length === 0 && calls.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-gray-500 dark:text-gray-400 px-8">
              {isSelfChat ? (
                <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center">
                  <Icon name="bookmark" className="w-7 h-7" />
                </div>
              ) : (
                <img
                  src="/app/empty-chat-3d.webp"
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                  className="w-24 h-24 object-contain"
                />
              )}
              {isSelfChat ? (
                <p className="text-sm text-center text-gray-600 dark:text-gray-300 max-w-sm leading-relaxed">
                  {t('chat.savedMessages.empty')}
                </p>
              ) : (
                <p className="text-sm text-center text-gray-600 dark:text-gray-300">
                  {t('chat.empty.noMessages')}
                  <br />
                  {t('chat.empty.startConversation')}
                </p>
              )}
              <p className="text-xs text-center inline-flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                <Icon name="lock" className="w-3.5 h-3.5" /> {t('chat.empty.e2e')}
              </p>
            </div>
          ) : (
            <VirtualHistory scrollRef={scrollRef} focus={history.focus} followBottom={!showInChatSearch && isAtBottom && !history.page.hasNewer && !(primaAperturaRef.current && firstUnreadIndex >= 0 && !utenteHaScorsoRef.current)} keepBottomOnResize={!showInChatSearch && !history.page.hasNewer} items={messageNodes.map((node,index)=>({key:isValidElement(node)?String(node.key ?? index):String(index),node}))} />
          )}
          {/* Bolla ottimistica: nascosta appena convMessages contiene il rumorId
              atteso, sia che arrivi via echo relay sia via persistAndDispatch. */}
          {optimisticText && (
            optimisticRumorId == null ||
            !convMessages.some(m => m.rumorId === optimisticRumorId)
          ) && (
            <div className="flex justify-end mt-2">
              <div className="motion-bubble-own max-w-[75%] rounded-2xl rounded-br-sm px-4 py-2 bg-primary/60 text-white flex items-center gap-2 select-none">
                <span className="text-sm leading-relaxed whitespace-pre-wrap break-words">{optimisticText}</span>
                <span className="w-3 h-3 border-2 border-white/70 border-t-transparent rounded-full animate-spin shrink-0" />
              </div>
            </div>
          )}
          <div ref={bottomRef} className="h-6 shrink-0" aria-hidden="true" />
        </div>

        {/* Bottone scroll-in-fondo, assoluto sopra l'area scrollabile */}
        {scrollBtnPresence.mounted && (
          <button
            onClick={() => { utenteHaScorsoRef.current = true; setIsAtBottom(true); setUnreadBelow(0); history.navigate('latest') }}
            className={`absolute bottom-4 right-4 z-10 w-9 h-9 touch:w-11 touch:h-11 rounded-full bg-white dark:bg-amoled-elevated shadow-modal-light dark:shadow-modal-dark border border-obsidian-line/80 dark:border-amoled-border hover:border-primary/40 flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 press-scale transition-colors ${
              scrollBtnPresence.state === 'closing' ? 'motion-scroll-btn-out pointer-events-none' : 'motion-scroll-btn-in'
            }`}
            title={
              unreadBelow > 0
                ? t('chat.scroll.unread', { count: unreadBelow })
                : t('chat.scroll.latest')
            }
            aria-label={
              unreadBelow > 0
                ? t('chat.scroll.unreadAria', { count: unreadBelow })
                : t('chat.scroll.latest')
            }
          >
            <Icon name="chevronDown" className="w-5 h-5" />
            {unreadBelow > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-purple-600 text-white text-xs font-bold flex items-center justify-center leading-none shadow-sm pointer-events-none">
                {unreadBelow > 99 ? '99+' : unreadBelow}
              </span>
            )}
          </button>
        )}
      </div>

      {nip46AuthPending && loginMethod === 'nip46' && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-t border-amber-200 dark:border-amber-900/50 shrink-0">
          <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
            <Trans k="chat.nip46.authorize" code={Forte} />
          </p>
        </div>
      )}

      {sendError && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/50 border-t border-red-100 dark:border-red-900/50 shrink-0 flex items-center justify-between gap-2">
          <p className="text-xs text-red-500 dark:text-red-400">{sendError}</p>
          <button
            onClick={() => setSendError(null)}
            className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-300 transition-colors"
            aria-label={t('chat.dismissError')}
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Errori delle chiamate. Lo store li scriveva da sempre e nessun
          componente li leggeva: microfono negato, chiamata non partita,
          segnale non pubblicato, tutti finivano in un campo che non
          compariva da nessuna parte. Dal lato utente era un pulsante che
          non fa niente, che e' il modo peggiore di fallire. */}
      {callError && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/50 border-t border-red-100 dark:border-red-900/50 shrink-0 flex items-center justify-between gap-2">
          <p className="text-xs text-red-500 dark:text-red-400">{callError}</p>
          <button
            onClick={dismissCallError}
            className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-300 transition-colors"
            aria-label={t('chat.dismissError')}
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}

      {forwardToast && (
        <div className="px-4 py-2 bg-green-50 dark:bg-green-950/50 border-t border-green-100 dark:border-green-900/50 shrink-0">
          <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5">
            <Icon name="forward" className="w-3.5 h-3.5" /> {t('chat.forwarded')}
          </p>
        </div>
      )}

      <MessageInput
        onSend={handleSend}
        onSendMedia={handleSendMedia}
        encryptMedia
        onSendLocation={handleSendLocation}
        disabled={!hasKey && !isRemoteLogin(loginMethod ?? 'generated')}
        storageKey={contactPubkey}
        shareTargetKind="chat"
        shareTargetId={contactPubkey}
        externalFiles={droppedFiles}
        onExternalFilesConsumed={() => setDroppedFiles([])}
        replyTo={replyTo}
        replyToSenderLabel={replyToSenderLabel}
        onCancelReply={() => setReplyTo(null)}
      />

      {/* Modale inoltro */}
      {forwardMsgs.length > 0 && (
        <Modal onClose={() => setForwardMsgs([])} title={t('chat.forward.title')}>
          <div>
            {!isSelfChat && publicKey && (
              <button
                onClick={() => handleSendForward(publicKey)}
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors text-left border-b border-gray-100 dark:border-amoled-border"
              >
                <SavedMessagesAvatar size="sm" />
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                  {t('chat.savedMessages.title')}
                </span>
              </button>
            )}

            {isSelfChat &&
              conversations.filter(c => c.contactPubkey !== contactPubkey && !(publicKey && (blockedByOwner[publicKey] ?? []).includes(c.contactPubkey))).length === 0 &&
              groups.filter(g => !g.removed && !g.unconfirmed).length === 0 && (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">
                {t('chat.forward.empty')}
              </p>
            )}

            {groups.filter(g => !g.removed && !g.unconfirmed).length > 0 && (
              <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {t('chat.section.groups')}
              </p>
            )}
            {groups.filter(g => !g.removed && !g.unconfirmed).map(g => (
              <button
                key={g.groupId}
                onClick={() => handleSendForwardToGroup(g.groupId)}
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors text-left"
              >
                <span className="w-8 h-8 rounded-full bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                  <Icon name="contacts" className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{g.name}</span>
              </button>
            ))}

            {conversations.filter(c => c.contactPubkey !== contactPubkey && c.contactPubkey !== publicKey && !(publicKey && (blockedByOwner[publicKey] ?? []).includes(c.contactPubkey))).length > 0 && (
              <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {t('chat.contacts.title')}
              </p>
            )}
            {conversations.filter(c => c.contactPubkey !== contactPubkey && c.contactPubkey !== publicKey && !(publicKey && (blockedByOwner[publicKey] ?? []).includes(c.contactPubkey))).map(conv => {
              const p = getProfile(conv.contactPubkey)
              const nick = getNickname(conv.contactPubkey)
              const name = resolveDisplayName(nick, p, conv.contactPubkey)
              return (
                <button
                  key={conv.contactPubkey}
                  onClick={() => handleSendForward(conv.contactPubkey)}
                  className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors text-left"
                >
                  <Avatar pubkey={conv.contactPubkey} picture={p?.picture} name={p?.display_name ?? p?.name} size="sm" />
                  <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{name}</span>
                </button>
              )
            })}
          </div>
        </Modal>
      )}

      {showMediaGallery && (
        <ChatMediaGalleryModal
          conversationId={contactPubkey}
          loadedMessages={convMessages}
          onClose={() => setShowMediaGallery(false)}
          onJumpToMessage={jumpAndHighlight}
        />
      )}

      {profilePubkey && (
        <ProfileModal pubkey={profilePubkey} nostrClient={nostrClient} onClose={() => setProfilePubkey(null)} />
      )}
      {confirmDeleteEveryone && (
        <ConfirmModal
          title={t('ui.confirm.deleteForEveryone.title')}
          body={t('ui.confirm.deleteForEveryone.body')}
          confirmLabel={t('ui.confirm.deleteForEveryone.action')}
          cancelLabel={t('ui.confirm.cancel')}
          onConfirm={() => {
            const target = confirmDeleteEveryone
            setConfirmDeleteEveryone(null)
            void handleDeleteForEveryone(target)
          }}
          onCancel={() => setConfirmDeleteEveryone(null)}
        />
      )}
      {confirmBlockAndDelete && (
        <ConfirmModal
          title={t('ui.confirm.blockAndDelete.title')}
          body={t('ui.confirm.blockAndDelete.body')}
          confirmLabel={t('ui.confirm.blockAndDelete.action')}
          cancelLabel={t('ui.confirm.cancel')}
          onConfirm={() => {
            setConfirmBlockAndDelete(false)
            void handleBlockAndDeleteRequest()
          }}
          onCancel={() => setConfirmBlockAndDelete(false)}
        />
      )}
    </div>
  )
}
