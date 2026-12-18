import { MessageDateSeparator } from './MessageDateSeparator'
import { useMessageHistory } from '../../hooks/useMessageHistory'
import { HistoryNotice } from './HistoryNotice'
import { scrollDecision, useUserScrollIntent } from '../../hooks/useUserScrollIntent'
import { VirtualHistory } from './VirtualHistory'
import { messageTime } from '../../lib/db/messageHistory'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { randomUUID } from '../../lib/uuid'
import { useGroupStore } from '../../store/groupStore'
import { useChatStore } from '../../store/chatStore'
import { resolveDisplayName } from '../../lib/displayName'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { MessageBubble } from './MessageBubble'
import { MessageInput } from './MessageInput'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { ProfileModal } from './ProfileModal'
import { ChatMediaGalleryModal } from './ChatMediaGalleryModal'
import { ChatSearchBar } from './ChatSearchBar'
import { GroupInfoPanel } from './GroupInfoPanel'
import { Modal } from '../ui/Modal'
import { isSameDay } from 'date-fns'
import { createGroupGiftWraps, createGroupControlGiftWraps, buildAndPublishGroupEvent, encodeGroupFileContent, encodeGroupControl } from '../../lib/nostr/nip17Group'
import { createGiftWrapsAny } from '../../lib/nostr/nip17'
import { useReactionStore } from '../../store/reactionStore'
import { contestoGruppo, reazioniNelContesto } from '../../lib/chat/contestoReazione'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useHiddenMessagesStore } from '../../store/hiddenMessagesStore'
import { useEphemeralTimerStore } from '../../store/ephemeralTimerStore'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import { saveMessage, getCurrentGroupKey, deleteMessageById, getMembersForGroup, deleteGroup } from '../../lib/db/database'
import { confirmUnconfirmedGroup, withGroupMutation } from '../../lib/nostr/groupConsent'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import type { NostrClient } from '../../lib/nostr/client'
import type { Event } from 'nostr-tools'
import { pubblicaEventiGruppo, ripubblicaGruppo } from '../../lib/chat/ritrasmissioneGruppi'
import { fileMetaDi } from '../../lib/chat/ritrasmissione'
import type { DecryptedMessage } from '../../types/nostr'
import type { LoginMethod } from '../../lib/nostr/nip17Group'
import type { FileMeta } from '../../lib/nostr/nip17'
import { GroupAvatar } from '../ui/GroupAvatar'
import { useTranslation, type TranslationKey } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

interface Props {
  groupId: string
  nostrClient: NostrClient | null
  onBack?: () => void
  loginMethod: LoginMethod
  scrollToMessageId?: string | null
}

// Durate del timer effimero di gruppo (NIP-40). 0 = disattivato.
// Le etichette sono CHIAVI e non frasi: sono a livello di modulo, quindi non
// possono chiamare un hook, e riusano `chat.timer.*`, che rende le stesse
// durate con lo stesso senso nella chat privata.
const GROUP_EPHEMERAL_OPTIONS: { label: TranslationKey; seconds: number }[] = [
  { label: 'chat.timer.off', seconds: 0 },
  { label: 'chat.timer.1h', seconds: 3600 },
  { label: 'chat.timer.1d', seconds: 86400 },
  { label: 'chat.timer.1w', seconds: 604800 },
]

// Mappa {sender: {emoji, ts}} → {sender: emoji} per MessageBubble.
function emojiMap(entries?: Record<string, { emoji: string; ts: number }>): Record<string, string> | undefined {
  if (!entries) return undefined
  const out: Record<string, string> = {}
  for (const [s, e] of Object.entries(entries)) out[s] = e.emoji
  return out
}

// Member list per il wrapping Tipo A letta dal DB al momento del wrap, NON da
// group.members dello store: dopo un replace-style (rimozione propagata, fix F2)
// la copia zustand può essere stale e l'ex-membro continuerebbe a ricevere i wrap.
const currentMemberPubkeys = async (groupId: string): Promise<string[]> =>
  (await getMembersForGroup(groupId)).map(m => m.pubkey)

/** Distanza da un bordo della finestra a cui parte il caricamento continuo. */
const HISTORY_EDGE_PX = 400

export function GroupChatWindow({ groupId, nostrClient, onBack, loginMethod, scrollToMessageId }: Props) {
  const { t } = useTranslation()
  const { publicKey } = useAuthStore()
  const { groups, setGroupMessages, addGroupMessage, updateGroupMessage, upsertGroupConversation, removeGroupMessage, groupKeys, deleteGroup: deleteGroupStore } = useGroupStore()

  // Coda di uscita (audit 2026-12-05, W-UX-3): wrap 1059 del Tipo A o evento
  // 1060 del Tipo B, ciascuno con la sua pubblicazione.
  const pubblicaEvento = (e: Event) => e.kind === 1059
    ? nostrClient!.publish(e)
    : nostrClient!.publishGroupEvent(e as any) // eslint-disable-line @typescript-eslint/no-explicit-any
  // Un messaggio che nessun relay ha accettato resta "non inviato", con Riprova,
  // invece di sembrare partito.
  const segnaNonInviato = async (msg: DecryptedMessage) => {
    const fallito: DecryptedMessage = { ...msg, sendState: 'failed' }
    await saveMessage(fallito)
    updateGroupMessage(fallito)
    setSendError({ chiave: 'chat.error.notSent' })
  }
  const pubblicaOSegna = async (msg: DecryptedMessage, eventi: Event[]) => {
    const ok = nostrClient ? await pubblicaEventiGruppo(msg.id, eventi, pubblicaEvento) : false
    if (!ok) await segnaNonInviato(msg)
  }
  const { conversations, addMessage, upsertConversation } = useChatStore()
  const { getProfile, isStale } = useProfileStore()
  const { getNickname } = useNicknameStore()
  const reactionsByRumor = useReactionStore((s) => s.byRumor)
  // Timer effimero per-gruppo (locale: ogni membro decide la scadenza dei PROPRI invii;
  // ogni messaggio porta la sua expiration, quindi scade per tutti). Niente control sync.
  const ephemeralSeconds = useEphemeralTimerStore((s) => (publicKey ? s.timers[publicKey]?.[groupId]?.seconds ?? 0 : 0))
  const setGroupTimer = useEphemeralTimerStore((s) => s.setTimer)
  const computeExpiration = (): number | undefined =>
    ephemeralSeconds > 0 ? Math.floor(Date.now() / 1000) + ephemeralSeconds : undefined

  // Ordine nomi UNICO (nickname → display_name → name → nip05 verificato → npub).
  const resolveSenderName = (pubkey: string): string =>
    resolveDisplayName(getNickname(pubkey), getProfile(pubkey), pubkey)
  const history=useMessageHistory(groupId,publicKey,0,false,scrollToMessageId)
  const {loading}=history
  const scrollRef=useRef<HTMLDivElement>(null)
  const isUserScroll=useUserScrollIntent(scrollRef)
  // Risposte: solo Tipo A. Il kind:1060 del Tipo B non porta un tag "e" (vedi
  // buildGroupEventTemplate), quindi li' la citazione non viaggerebbe e mostrarla
  // in locale sarebbe una bugia: la vedrebbe solo chi l'ha scritta.
  const [replyTo, setReplyTo] = useState<DecryptedMessage | null>(null)
  const [forwardContent, setForwardContent] = useState<string | null>(null)
  const [forwardToast, setForwardToast] = useState(false)
  const [sendError, setSendError] = useMessaggio()
  // Doppio tocco su "Riprova" dopo un ricaricamento: senza questo il messaggio
  // partiva due volte (la coda in memoria, che fa da guardia, non c'è più).
  const riprovaInCorso = useRef(new Set<string>())
  const [optimisticText, setOptimisticText] = useState<string | null>(null)
  const [optimisticRumorId, setOptimisticRumorId] = useState<string | null>(null)
  const [showInfo, setShowInfo] = useState(false)
  const [showMediaGallery, setShowMediaGallery] = useState(false)
  const [showInChatSearch, setShowInChatSearch] = useState(false)
  const [inChatSearchQuery, setInChatSearchQuery] = useState('')
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current) }, [])
  const jumpAndHighlight = (id: string) => {
    setHighlightedMessageId(id)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(null), 2200)
    void history.jump(id)
  }
  useEffect(() => { setShowInChatSearch(false); setInChatSearchQuery(''); setHighlightedMessageId(null) }, [groupId])
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setShowInChatSearch(true)
        queueMicrotask(() => document.querySelector<HTMLInputElement>('[data-chat-search-input]')?.focus())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const [showTimerMenu, setShowTimerMenu] = useState(false)
  const timerMenuRef = useRef<HTMLDivElement>(null)
  const [profilePubkey, setProfilePubkey] = useState<string | null>(null)

  useEffect(() => {
    if (!showTimerMenu) return
    const onMouseDown = (e: MouseEvent) => {
      if (timerMenuRef.current && !timerMenuRef.current.contains(e.target as Node)) setShowTimerMenu(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowTimerMenu(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [showTimerMenu])
  const bottomRef = useRef<HTMLDivElement>(null)
  const lastScrollClientHeightRef = useRef<number | null>(null)
  const [isAtBottom, setIsAtBottom] = useState(true)

  useEffect(() => {
    lastScrollClientHeightRef.current = null
  }, [groupId])

  const scrollToBottom = (behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current
    if (!el) return
    if (behavior === 'smooth' && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }

  const group = groups.find(g => g.groupId === groupId)
  const msgs=history.page.messages
  // Autore del messaggio CITATO, per rumorId. In un gruppo non si puo' dedurre
  // dall'interlocutore come nella chat 1:1: chi ha scritto il messaggio citato puo'
  // essere chiunque, e `replyToIsOwn` distingue solo noi da "un altro".
  const authorByRumorId = useMemo(() => {
    const m = new Map<string, string>()
    for (const x of msgs) if (x.rumorId) m.set(x.rumorId, x.senderPubkey)
    return m
  }, [msgs])
  const citedAuthorLabel = (msg: DecryptedMessage): string | undefined => {
    if (msg.replyToContent == null || msg.replyToIsOwn == null) return undefined
    if (msg.replyToIsOwn) return t('chat.you')
    const author = msg.replyToId ? authorByRumorId.get(msg.replyToId) : undefined
    // Citato non piu' in memoria (scrollato via, o arrivato prima di noi): meglio
    // un'etichetta generica che un nome sbagliato.
    return author ? resolveSenderName(author) : t('chat.quotedMessage')
  }
  const groupKey = groupKeys[groupId]

  // NIP-40: purge dei messaggi di gruppo effimeri scaduti (DB + store). Al mount, ad
  // ogni cambio di msgs e ogni 30s (per le scadenze che maturano a gruppo aperto).
  useEffect(() => {
    const purge = () => {
      const now = Math.floor(Date.now() / 1000)
      const expired = msgs.filter(m => m.expiresAt != null && m.expiresAt <= now)
      if (expired.length === 0) return
      expired.forEach(m => { deleteMessageById(m.id).catch(() => {}) })
      setGroupMessages(groupId, msgs.filter(m => m.expiresAt == null || m.expiresAt > now))
    }
    purge()
    const iv = setInterval(purge, 30000)
    return () => clearInterval(iv)
  }, [msgs, groupId]) // eslint-disable-line

  // Scarica i profili (kind:0) dei mittenti del gruppo. Senza questo i nomi si
  // risolvono solo per chi è già nelle chat private (profilo già in cache):
  // gli altri mittenti restano npub. Stesso pattern di ConversationList; isStale
  // evita refetch inutili.
  useEffect(() => {
    if (!nostrClient) return
    const signal = { cancelled: false }
    const pubkeys = new Set<string>()
    for (const m of msgs) if (!m.isOwn) pubkeys.add(m.senderPubkey)
    for (const pk of pubkeys) {
      if (isStale(pk)) {
        fetchAndStoreProfile(nostrClient, pk, signal)
          .catch(err => console.warn('[GroupChatWindow] fetchProfile errore:', err))
      }
    }
    return () => { signal.cancelled = true }
  }, [groupId, msgs.length, nostrClient]) // eslint-disable-line

  // Scroll al fondo quando arrivano nuovi messaggi
  useLayoutEffect(() => {
    if (isAtBottom && !history.page.hasNewer) scrollToBottom('auto')
  }, [msgs[msgs.length-1]?.id, isAtBottom])

  // Come ChatWindow: solo un gesto vero stacca la vista dagli ultimi messaggi,
  // e vicino ai bordi la finestra della cronologia scorre da sola.
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const prevHeight = lastScrollClientHeightRef.current
    lastScrollClientHeightRef.current = el.clientHeight
    if (prevHeight !== null && prevHeight !== el.clientHeight) {
      const prevFromBottom = el.scrollHeight - el.scrollTop - prevHeight
      if (!history.page.hasNewer && (isAtBottom || prevFromBottom < 80)) {
        scrollToBottom('auto')
        setIsAtBottom(true)
        return
      }
    }
    const d = scrollDecision({ user: isUserScroll(), scrollTop: el.scrollTop, fromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
      bottomThreshold: 60, edge: HISTORY_EDGE_PX, loading: history.loading, hasOlder: history.page.hasOlder, hasNewer: history.page.hasNewer })
    setIsAtBottom(d.atBottom)
    if (d.following !== undefined) history.setFollowing(d.following)
    if (d.extend) history.extend(d.extend)
  }

  // Chiave della reazione: Tipo A → rumorId; Tipo B → id del messaggio kind:1060
  // (i messaggi Tipo B si salvano con id=event.id, senza rumorId).
  const reactionTargetId = (message: DecryptedMessage): string | undefined =>
    group?.groupType === 'small' ? message.rumorId : message.id

  // Reazione di gruppo. Tipo A (small): kind:7 wrappato a tutti i membri (ricezione
  // via dispatch kind:7 di ChatLayout, per rumorId). Tipo B (large): envelope di
  // controllo dentro un kind:1060 cifrato con la group key (ricezione via dispatch
  // 1060 di ChatLayout). Vedi docs/wire-format.md.
  const handleReact = async (message: DecryptedMessage, emoji: string) => {
    if (!nostrClient || !publicKey || !group || group.unconfirmed || group.removed) return
    const target = reactionTargetId(message)
    if (!target) return
    try {
      if (group.groupType === 'small') {
        const memberPubkeys = await currentMemberPubkeys(groupId)
        const { wraps } = await createGroupControlGiftWraps(
          7, emoji, groupId, memberPubkeys, publicKey, loginMethod, [['e', target]]
        )
        // FL-23: reazione locale, contesto = questo gruppo.
        useReactionStore.getState().setReaction(target, publicKey, emoji, Math.floor(Date.now() / 1000), contestoGruppo(groupId))
        await Promise.all(wraps.map(w => nostrClient.publish(w)))
      } else {
        const key = groupKey ?? await getCurrentGroupKey(groupId)
        if (!key) throw new Error(t('chat.group.noKey'))
        const event = await buildAndPublishGroupEvent(
          encodeGroupControl('reaction', target, emoji), groupId, key.keyHex, loginMethod, key.keyVersion
        )
        // FL-23: reazione locale, contesto = questo gruppo.
        useReactionStore.getState().setReaction(target, publicKey, emoji, Math.floor(Date.now() / 1000), contestoGruppo(groupId))
        await nostrClient.publishGroupEvent(event as any)  // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    } catch (e) {
      console.error('Reazione gruppo fallita:', e)
    }
  }

  // Elimina per tutti in un gruppo (best-effort, NIP-09). Tipo A: kind:5 wrappato a
  // tutti i membri (target = rumorId). Tipo B: envelope di controllo delete in un
  // kind:1060 (target = id del messaggio). Rimuove subito la copia locale + tombstone.
  const handleForward = (content: string) => setForwardContent(content)

  const forwardDone = () => {
    setForwardContent(null)
    setForwardToast(true)
    setTimeout(() => setForwardToast(false), 2500)
  }

  /** Inoltro a un contatto: DM NIP-17 normale, come dalla chat 1:1. */
  const handleForwardToContact = async (targetPubkey: string) => {
    if (!forwardContent || !nostrClient || !publicKey) return
    try {
      const { toRecipient, toSelf, rumorId } = await createGiftWrapsAny(
        forwardContent, publicKey, targetPubkey, loginMethod
      )
      await nostrClient.publishDmPair(toRecipient, toSelf, targetPubkey)
      const msg: DecryptedMessage = {
        id: toSelf.id,
        conversationId: targetPubkey,
        senderPubkey: publicKey,
        content: forwardContent,
        createdAt: Math.floor(Date.now() / 1000),
        isOwn: true,
        rumorId
      }
      await saveMessage(msg)
      addMessage(msg)
      upsertConversation(msg)
      forwardDone()
    } catch (e) {
      console.error('Inoltro a contatto fallito:', e)
      setSendError(daErrore(e, 'chat.forward.failed'))
    }
  }

  /**
   * Inoltro a un ALTRO gruppo. Il testo riparte da zero come messaggio nuovo di
   * quel gruppo: niente citazione, niente riferimento all'origine. E' voluto - 
   * portarsi dietro il gruppo di provenienza direbbe al destinatario dove
   * eravamo, ed e' un metadato che non gli spetta.
   */
  const handleForwardToGroup = async (targetGroupId: string) => {
    if (!forwardContent || !nostrClient || !publicKey) return
    const target = groups.find(g => g.groupId === targetGroupId)
    if (!target || target.unconfirmed || target.removed) return
    try {
      if (target.groupType === 'small') {
        const memberPubkeys = await currentMemberPubkeys(targetGroupId)
        const { wraps, rumorId } = await createGroupGiftWraps(
          forwardContent, targetGroupId, memberPubkeys, publicKey, loginMethod
        )
        const msg: DecryptedMessage = {
          id: rumorId,
          conversationId: targetGroupId,
          groupId: targetGroupId,
          senderPubkey: publicKey,
          content: forwardContent,
          createdAt: Math.floor(Date.now() / 1000),
          isOwn: true,
          rumorId
        }
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        await Promise.all(wraps.map(w => nostrClient.publish(w)))
      } else {
        const key = await getCurrentGroupKey(targetGroupId)
        if (!key) throw new Error(t('chat.group.noKey'))
        const event = await buildAndPublishGroupEvent(
          forwardContent, targetGroupId, key.keyHex, loginMethod, key.keyVersion
        )
        const msg: DecryptedMessage = {
          id: event.id ?? randomUUID(),
          conversationId: targetGroupId,
          groupId: targetGroupId,
          senderPubkey: publicKey,
          content: forwardContent,
          createdAt: Math.floor(Date.now() / 1000),
          isOwn: true
        }
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        await nostrClient.publishGroupEvent(event as any)  // eslint-disable-line @typescript-eslint/no-explicit-any
      }
      forwardDone()
    } catch (e) {
      console.error('Inoltro a gruppo fallito:', e)
      setSendError(daErrore(e, 'chat.forward.failed'))
    }
  }

  /** Elimina solo la PROPRIA copia (nessun evento sui relay), come nella chat 1:1. */
  const handleDeleteMessage = async (m: DecryptedMessage) => {
    // Tombstone PRIMA della cancellazione: il gift wrap resta sui relay e senza
    // questo il messaggio tornava alla prima ri-consegna.
    //
    // Si nascondono ENTRAMBI gli id, e serve davvero: i PROPRI messaggi di gruppo
    // vengono salvati all'invio con id = rumorId, mentre l'eco che torna dai relay
    // sarebbe salvata con l'id del gift wrap. Due id per lo stesso messaggio - 
    // nascondendone uno solo, il proprio messaggio riappariva al reload mentre
    // quello altrui (che ha un id solo) restava nascosto.
    if (publicKey) {
      const hide = useHiddenMessagesStore.getState().hide
      hide(publicKey, m.id)
      if (m.rumorId && m.rumorId !== m.id) hide(publicKey, m.rumorId)
    }
    await deleteMessageById(m.id)
    removeGroupMessage(m.id)
  }

  const handleDeleteForEveryone = async (message: DecryptedMessage) => {
    if (!nostrClient || !publicKey || !group || group.unconfirmed || group.removed || !message.isOwn) return
    try {
      if (group.groupType === 'small') {
        if (!message.rumorId) return
        const memberPubkeys = await currentMemberPubkeys(groupId)
        const { wraps } = await createGroupControlGiftWraps(
          5, '', groupId, memberPubkeys, publicKey, loginMethod, [['e', message.rumorId]]
        )
        useDeletedMessagesStore.getState().markDeleted(publicKey, message.rumorId, publicKey)
        await deleteMessageById(message.id)
        removeGroupMessage(message.id)
        await Promise.all(wraps.map(w => nostrClient.publish(w)))
      } else {
        const key = groupKey ?? await getCurrentGroupKey(groupId)
        if (!key) throw new Error(t('chat.group.noKey'))
        const event = await buildAndPublishGroupEvent(
          encodeGroupControl('delete', message.id), groupId, key.keyHex, loginMethod, key.keyVersion
        )
        useDeletedMessagesStore.getState().markDeleted(publicKey, message.id, publicKey)
        await deleteMessageById(message.id)
        removeGroupMessage(message.id)
        await nostrClient.publishGroupEvent(event as any)  // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    } catch (e) {
      console.error('Elimina per tutti (gruppo) fallito:', e)
    }
  }

  // Citazione di un messaggio rimandato con "Riprova": quella che il messaggio
  // aveva, non quella che l'utente sta scrivendo adesso nel composer.
  type Citazione = { rumorId?: string; content?: string; isOwn?: boolean }

  /** Vero se il messaggio è stato creato e salvato (spedito o segnato "non inviato"). */
  const inviaTesto = async (content: string, citazione?: Citazione): Promise<boolean> => {
    if (!publicKey || !group || group.unconfirmed || group.removed) return false
    setSendError(null)
    setOptimisticText(content)

    const expiration = computeExpiration()
    try {
      if (group.groupType === 'small') {
        const memberPubkeys = await currentMemberPubkeys(groupId)
        // Si cita il rumorId, non l'id locale: nel Tipo A ogni destinatario riceve
        // un gift wrap con id diverso, quindi solo il rumorId e' un'ancora che
        // anche gli ALTRI sanno risolvere (ChatLayout, getMessageByRumorId).
        const citedRumorId = citazione ? citazione.rumorId : replyTo?.rumorId
        const citedContent = citazione
          ? citazione.content
          : replyTo
            ? (replyTo.content.trim() || replyTo.mediaUrl || undefined)?.slice(0, 100)
            : undefined
        const citedIsOwn = citazione ? citazione.isOwn : replyTo?.isOwn
        if (!citazione) setReplyTo(null)
        const { wraps, rumorId } = await createGroupGiftWraps(
          content, groupId, memberPubkeys, publicKey, loginMethod, citedRumorId, undefined, expiration
        )
        const msg: DecryptedMessage = {
          id: rumorId,
          conversationId: groupId,
          groupId,
          senderPubkey: publicKey,
          content,
          createdAt: Math.floor(Date.now() / 1000),
          isOwn: true,
          rumorId,
          replyToId: citedRumorId,
          replyToContent: citedContent,
          replyToIsOwn: citedIsOwn,
          expiresAt: expiration
        }
        // Salva in DB prima di pubblicare: quando il relay echeggia il gift wrap,
        // getMessageByRumorId trova già il record e scarta il duplicato.
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        setOptimisticRumorId(rumorId)
        await pubblicaOSegna(msg, wraps)
      } else {
        // Tipo B: kind:1060
        const key = groupKey ?? await getCurrentGroupKey(groupId)
        if (!key) throw new Error(t('chat.group.noKey'))
        // buildAndPublishGroupEvent firma soltanto (la publish è separata, sotto).
        const event = await buildAndPublishGroupEvent(content, groupId, key.keyHex, loginMethod, key.keyVersion, expiration)
        const msg: DecryptedMessage = {
          id: event.id ?? randomUUID(),
          conversationId: groupId,
          groupId,
          senderPubkey: publicKey,
          content,
          createdAt: Math.floor(Date.now() / 1000),
          isOwn: true,
          expiresAt: expiration
        }
        // Salva PRIMA di pubblicare (come il Tipo A): publish() lancia se tutti i
        // relay rifiutano il kind:1060 (kind non standard o AUTH in scrittura) e
        // senza questo ordine il messaggio proprio non veniva mai persistito →
        // spariva dopo il reload. Salvare con id=event.id permette anche il dedup
        // dell'eco del relay in onEvent (getMessageById).
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        // optimisticRumorId = event.id: il Tipo B salva con id=event.id (niente
        // rumorId), così la bolla ottimistica si nasconde appena il messaggio
        // reale è nello store, invece di restare doppia con la rotella.
        setOptimisticRumorId(event.id)
        setOptimisticText(null)
        // Publish in background: il messaggio è già salvato e mostrato. publish()
        // attende TUTTI i relay (Promise.allSettled) e il kind:1060 non standard
        // può essere lento, non blocchiamo la UI su questo.
        void pubblicaOSegna(msg, [event as Event])
        return true
      }
      setOptimisticText(null)
      setOptimisticRumorId(null)
      return true
    } catch (e) {
      setSendError(daErrore(e, 'chat.error.sendFailed'))
      setOptimisticText(null)
      return false
    }
  }
  const handleSend = async (content: string) => { await inviaTesto(content) }

  // Media E2EE di gruppo. Tipo A: rumor kind:15 per ogni membro (chiave nei tag
  // cifrati del rumor). Tipo B: envelope { url, file } dentro il content cifrato
  // del kind:1060 (i tag del 1060 sono pubblici, la chiave non può starci). In
  // entrambi i casi su NIP-96 finisce solo ciphertext.
  const inviaMedia = async (
    mediaUrl: string,
    mediaType: 'image' | 'audio' | 'video' | 'file',
    meta?: FileMeta
  ): Promise<boolean> => {
    if (!publicKey || !group || group.unconfirmed || group.removed) return false
    setSendError(null)
    const now = Math.floor(Date.now() / 1000)
    const expiration = computeExpiration()
    const mediaFields: Partial<DecryptedMessage> = {
      mediaUrl, mediaType,
      mediaKey: meta?.decryptionKey,
      mediaNonce: meta?.decryptionNonce,
      mediaHash: meta?.hash,
      mediaMime: meta?.fileType,
    }
    try {
      if (group.groupType === 'small') {
        const memberPubkeys = await currentMemberPubkeys(groupId)
        const { wraps, rumorId } = await createGroupGiftWraps(
          mediaUrl, groupId, memberPubkeys, publicKey, loginMethod, undefined, meta, expiration
        )
        const msg: DecryptedMessage = {
          id: rumorId, conversationId: groupId, groupId, senderPubkey: publicKey,
          content: '', ...mediaFields, createdAt: now, isOwn: true, rumorId, expiresAt: expiration
        }
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        await pubblicaOSegna(msg, wraps)
      } else {
        const key = groupKey ?? await getCurrentGroupKey(groupId)
        if (!key) throw new Error(t('chat.group.noKey'))
        if (!meta) throw new Error(t('chat.error.mediaNotEncrypted'))
        const envelope = encodeGroupFileContent(mediaUrl, meta)
        const event = await buildAndPublishGroupEvent(envelope, groupId, key.keyHex, loginMethod, key.keyVersion, expiration)
        const msg: DecryptedMessage = {
          id: event.id ?? randomUUID(), conversationId: groupId, groupId,
          senderPubkey: publicKey, content: '', ...mediaFields, createdAt: now, isOwn: true, expiresAt: expiration
        }
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        void pubblicaOSegna(msg, [event as Event])
      }
      return true
    } catch (e) {
      setSendError(daErrore(e, 'chat.error.mediaSendFailed'))
      return false
    }
  }
  const handleSendMedia = async (
    mediaUrl: string,
    mediaType: 'image' | 'audio' | 'video' | 'file',
    meta?: FileMeta
  ) => { await inviaMedia(mediaUrl, mediaType, meta) }

  // Riprova manuale. Prima si ripubblicano gli eventi già firmati e rimasti
  // indietro (nessun doppione per chi l'aveva ricevuto); se la coda non c'è
  // più (pagina ricaricata) il messaggio si rimanda da capo.
  const retryGroupSend = async (msg: DecryptedMessage) => {
    if (!nostrClient || riprovaInCorso.current.has(msg.id)) return
    riprovaInCorso.current.add(msg.id)
    try { await riprova(msg) } finally { riprovaInCorso.current.delete(msg.id) }
  }
  const riprova = async (msg: DecryptedMessage) => {
    setSendError(null)
    const esito = await ripubblicaGruppo(msg.id, pubblicaEvento)
    // Un altro tentativo (il giro automatico di ChatLayout) è già in corso:
    // l'esito lo segna lui, qui non c'è niente da dire.
    if (esito === 'inVolo') return
    if (esito === true) {
      const inviato: DecryptedMessage = { ...msg }
      delete inviato.sendState
      await saveMessage(inviato)
      updateGroupMessage(inviato)
      return
    }
    if (esito === false) {
      setSendError({ chiave: 'chat.error.retryFailed' })
      return
    }
    // Da capo: PRIMA il nuovo, e il vecchio si toglie solo se il nuovo esiste.
    // Al contrario, una firma annullata (NIP-07/46), una chiave di gruppo
    // mancante o un gruppo lasciato facevano sparire il messaggio per sempre.
    const rifatto = msg.mediaUrl
      ? await inviaMedia(msg.mediaUrl, msg.mediaType ?? 'file', fileMetaDi(msg))
      : await inviaTesto(msg.content, { rumorId: msg.replyToId, content: msg.replyToContent, isOwn: msg.replyToIsOwn })
    if (!rifatto) return
    await deleteMessageById(msg.id)
    removeGroupMessage(msg.id)
  }

  if (!group) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-500 dark:text-gray-400">
        {t('chat.group.notFound')}
      </div>
    )
  }

  // FL-03 (audit 2026-09-21): conferma di un gruppo nato da un `group_invite` di
  // uno SCONOSCIUTO. Fino a qui la lista dichiarata serviva solo a far arrivare i
  // messaggi; dalla conferma diventa AUTOREVOLE (gli admin in essa possono
  // aggiornare il roster e distribuire chiavi). E' l'unico tap che il fix aggiunge,
  // e solo per i gruppi che arrivano da chi non e' in rubrica.
  const handleConfirmGroup = async () => {
    if (!group || !publicKey) return
    setSendError(null)
    try {
      if (!await confirmUnconfirmedGroup(groupId, publicKey, () => useAuthStore.getState().publicKey === publicKey)) {
        setSendError({ chiave: 'settings.privacy.atRestDegraded.body' })
      }
    } catch (e) {
      setSendError(daErrore(e, 'chat.group.unconfirmed.body'))
    }
  }

  // Rifiuto: stesso percorso di "esci dal gruppo" (tombstone leftGroups PRIMA della
  // cancellazione locale), altrimenti il replay dell'invito dai relay lo
  // ricreerebbe al reload e il badge tornerebbe.
  const handleRejectGroup = async () => {
    if (!publicKey) return
    useLeftGroupsStore.getState().markLeft(publicKey, groupId)
    await withGroupMutation(groupId, async () => {
      if (useAuthStore.getState().publicKey !== publicKey) return
      await deleteGroup(groupId)
      if (useAuthStore.getState().publicKey !== publicKey) return
      deleteGroupStore(groupId)
      onBack?.()
    })
  }

  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-white dark:bg-amoled-bg">

      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface shrink-0">
        {onBack && (
          <button onClick={onBack} aria-label={t('chat.backToList')} className="w-8 h-8 touch:w-10 touch:h-10 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors md:hidden">
            <Icon name="back" className="w-5 h-5" />
          </button>
        )}
        <GroupAvatar name={group.name} picture={group.picture} size="md" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-gray-900 dark:text-gray-100 text-sm truncate">{group.name}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('chat.group.meta', {
              members: t('chat.group.members', { count: group.members.length }),
              access: group.groupType === 'small' ? t('chat.group.typeNip17') : t('chat.group.key'),
            })}
          </p>
        </div>
        <button
          onClick={() => setShowInChatSearch(v => !v)}
          className={`w-8 h-8 touch:w-10 touch:h-10 shrink-0 flex items-center justify-center rounded-lg transition-colors ${
            showInChatSearch ? 'text-primary bg-primary/10' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated'
          }`}
          title={t('chat.searchInChat')}
          aria-label={t('chat.searchInChat')}
        >
          <Icon name="search" className="w-4 h-4" />
        </button>
        <button
          onClick={() => setShowMediaGallery(true)}
          className="w-8 h-8 touch:w-10 touch:h-10 shrink-0 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
          title={t('chat.gallery.title')}
          aria-label={t('chat.gallery.title')}
        >
          <Icon name="image" className="w-4 h-4" />
        </button>
        <div ref={timerMenuRef} className="relative shrink-0">
          <button
            onClick={() => setShowTimerMenu(v => !v)}
            title={t('chat.timer.title')}
            aria-label={t('chat.timer.title')}
            aria-expanded={showTimerMenu}
            className={`w-8 h-8 touch:w-10 touch:h-10 flex items-center justify-center rounded-lg transition-colors ${
              ephemeralSeconds > 0 ? 'text-primary bg-primary/10' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated'
            }`}
          >
            <Icon name="timer" className="w-4 h-4" />
          </button>
          {showTimerMenu && (
            <div className="absolute right-0 mt-1 z-50 bg-white dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-xl shadow-xl py-1 min-w-[160px]">
              {GROUP_EPHEMERAL_OPTIONS.map(opt => (
                <button
                  key={opt.seconds}
                  onClick={() => {
                    if (publicKey) setGroupTimer(publicKey, groupId, opt.seconds, Math.floor(Date.now() / 1000))
                    setShowTimerMenu(false)
                  }}
                  className={`w-full flex items-center gap-1.5 text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-amoled-muted ${
                    ephemeralSeconds === opt.seconds ? 'text-primary font-medium' : 'text-gray-700 dark:text-gray-200'
                  }`}
                >
                  {ephemeralSeconds === opt.seconds && <Icon name="check" className="w-3.5 h-3.5 shrink-0" />}
                  {t(opt.label)}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          onClick={() => setShowInfo(true)}
          className="w-8 h-8 touch:w-10 touch:h-10 shrink-0 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
          title={t('chat.groupInfo.title')}
          aria-label={t('chat.groupInfo.title')}
        >
          <Icon name="contacts" className="w-4 h-4" />
        </button>
      </div>

      {showInChatSearch && (
        <ChatSearchBar
          conversationId={groupId}
          onJumpToMessage={jumpAndHighlight}
          onQueryChange={setInChatSearchQuery}
          onClose={() => { setShowInChatSearch(false); setInChatSearchQuery('') }}
        />
      )}

      <HistoryNotice page={history.page} error={history.error} onRetry={history.retry} />
      {/* Messaggi */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-x-none px-4 py-3 space-y-0.5 min-h-0"
        ref={scrollRef}
        style={{overflowAnchor:'none'}}
        onScroll={handleScroll}
      >
        {loading ? (
          <div className="flex justify-center py-8">
            <span className="w-5 h-5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : msgs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-gray-500 dark:text-gray-400 px-8">
            <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center">
              <Icon name="chat" className="w-7 h-7" />
            </div>
            <p className="text-sm text-center text-gray-600 dark:text-gray-300">{t('chat.group.noMessages')}<br />{t('chat.group.writeFirst')}</p>
            <p className="text-xs text-center inline-flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
              <Icon name="lock" className="w-3.5 h-3.5" /> {t('chat.group.encrypted')}
            </p>
          </div>
        ) : (
          <>
            <VirtualHistory scrollRef={scrollRef} focus={history.focus} followBottom={!showInChatSearch && isAtBottom && !history.page.hasNewer} keepBottomOnResize={!showInChatSearch && !history.page.hasNewer} items={msgs.map((msg, i) => {
              const prev = msgs[i - 1]
              const showDate = !prev || !isSameDay(new Date(messageTime(msg) * 1000), new Date(messageTime(prev) * 1000))
              const senderProfile = msg.isOwn ? null : getProfile(msg.senderPubkey)
              const senderName = msg.isOwn ? null : resolveSenderName(msg.senderPubkey)
              // Raggruppa messaggi consecutivi dello STESSO mittente entro 5' (angolo
              // top squadrato + nome mostrato una sola volta per gruppo). Parità col 1:1.
              const grouped = !!prev && !showDate && prev.senderPubkey === msg.senderPubkey && (msg.createdAt - prev.createdAt) < 300
              return {key:msg.id,node:(
                <div className={`rounded-xl -mx-1 px-1 transition-colors duration-500 ${highlightedMessageId === msg.id ? 'bg-purple-100 dark:bg-purple-900/30' : ''}`}>
                  {showDate && <MessageDateSeparator timestamp={msg.createdAt} />}
                  {/* Nome mittente per messaggi altrui, una volta per gruppo */}
                  {senderName && !grouped && (
                    <p className="text-xs text-purple-500 dark:text-purple-400 font-medium ml-12 mb-0.5 mt-1.5">
                      {senderName}
                    </p>
                  )}
                  <div className={`flex items-end gap-2 ${msg.isOwn ? 'justify-end' : 'justify-start'}`}>
                    {!msg.isOwn && (
                      <Avatar
                        pubkey={msg.senderPubkey}
                        picture={senderProfile?.picture}
                        name={senderProfile?.display_name ?? senderProfile?.name}
                        size="sm"
                        onClick={() => setProfilePubkey(msg.senderPubkey)}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <MessageBubble
                        grouped={grouped}
                        highlightQuery={showInChatSearch ? inChatSearchQuery : undefined}
                        message={msg}
                        replyToSenderLabel={citedAuthorLabel(msg)}
                        // FL-23: si mostrano solo le reazioni di QUESTO gruppo.
                        reactions={emojiMap(reazioniNelContesto(reactionsByRumor[reactionTargetId(msg) ?? ''], contestoGruppo(groupId)))}
                        myPubkey={publicKey ?? undefined}
                        onOpenReply={msg.replyToId ? () => jumpAndHighlight(msg.replyToId!) : undefined}
                        onReply={group?.groupType === 'small' ? () => setReplyTo(msg) : undefined}
                        onDelete={() => handleDeleteMessage(msg)}
                        // Inoltro non implementato nei gruppi: undefined e non una
                        // funzione vuota, cosi' la voce non compare nel menu
                        // (MessageBubble decide con Boolean(onForward)).
                        onForward={handleForward}
                        onReact={reactionTargetId(msg) ? (emoji) => handleReact(msg, emoji) : undefined}
                        onDeleteForEveryone={msg.isOwn ? () => handleDeleteForEveryone(msg) : undefined}
                        onRetry={msg.isOwn && msg.sendState === 'failed' ? () => { void retryGroupSend(msg) } : undefined}
                      />
                    </div>
                  </div>
                </div>
              )}
            })} />
            {/* Bolla ottimistica */}
            {optimisticText && !msgs.some(m => m.rumorId === optimisticRumorId || m.id === optimisticRumorId) && (
              <div className="flex justify-end">
                <div className="max-w-[70%] px-4 py-2 rounded-2xl bg-purple-500 text-white text-sm opacity-60 animate-pulse">
                  {optimisticText}
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>
      {!isAtBottom && !loading && msgs.length > 0 && (
        <button
          onClick={() => {if (history.page.hasNewer) history.navigate('latest');else scrollToBottom('smooth')}}
          className="absolute bottom-4 right-4 z-10 w-9 h-9 touch:w-11 touch:h-11 rounded-full bg-white dark:bg-amoled-elevated shadow-md border border-gray-200 dark:border-amoled-border flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
          title={t('chat.scroll.latest')}
          aria-label={t('chat.scroll.latest')}
        >
          <Icon name="chevronDown" className="w-5 h-5" />
        </button>
      )}
      </div>

      {sendError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-4 py-1.5 bg-red-50 dark:bg-red-950/30 border-t border-red-100 dark:border-red-900/30 shrink-0"
        >
          <p className="text-xs text-red-600 dark:text-red-400">{sendError}</p>
          <button
            type="button"
            onClick={() => setSendError(null)}
            aria-label={t('chat.input.dismissError')}
            className="text-red-400 hover:text-red-600 dark:hover:text-red-300 shrink-0 p-1 flex items-center justify-center"
          >
            <Icon name="close" className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {group?.unconfirmed && (
        // FL-03: il gruppo esiste, i messaggi arrivano, ma nessuno ha autorità su di
        // esso perché è nato da un invito di uno sconosciuto. Prima del consenso
        // non si invia verso il roster dichiarato; gli aggiornamenti restano
        // candidati e vengono rivalutati quando si conferma.
        <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/30 border-t border-amber-100 dark:border-amber-900/30 shrink-0">
          <div className="flex items-start gap-2.5">
            <Icon name="alert" className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {t('chat.group.unconfirmed.title')}
              </p>
              <p className="text-xs text-amber-600/90 dark:text-amber-400/80 mt-0.5">
                {t('chat.group.unconfirmed.body')}
              </p>
              <div className="flex gap-2 mt-2.5">
                <button
                  onClick={handleConfirmGroup}
                  className="px-3 py-1.5 text-xs rounded-xl bg-amber-500 text-white hover:bg-amber-600 transition-colors font-medium"
                >
                  {t('chat.group.unconfirmed.confirm')}
                </button>
                <button
                  onClick={handleRejectGroup}
                  className="px-3 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200 transition-colors"
                >
                  {t('chat.group.unconfirmed.reject')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {group?.removed ? (
        // Prende il POSTO dell'input invece di limitarsi a disabilitarlo: un campo
        // grigio non spiega niente, ed era proprio l'ambiguità da togliere, prima il
        // messaggio partiva, gli altri lo scartavano in silenzio e qui non compariva
        // alcun errore. Lo storico resta: sono anche messaggi nostri.
        <div className="px-4 py-3.5 bg-gray-50 dark:bg-amoled-elevated border-t border-gray-100 dark:border-amoled-border shrink-0 flex items-center gap-2.5">
          <Icon name="alert" className="w-4 h-4 text-gray-400 dark:text-gray-600 shrink-0" />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('chat.group.removed')}
          </p>
        </div>
      ) : group?.unconfirmed ? null : (
        <MessageInput
          onSend={handleSend}
          onSendMedia={handleSendMedia}
          encryptMedia
          storageKey={`group:${groupId}`}
          replyTo={replyTo}
          replyToSenderLabel={replyTo ? (replyTo.isOwn ? t('chat.you') : resolveSenderName(replyTo.senderPubkey)) : null}
          onCancelReply={() => setReplyTo(null)}
        />
      )}

      {showInfo && (
        <GroupInfoPanel groupId={groupId} onClose={() => setShowInfo(false)} nostrClient={nostrClient} />
      )}
      {forwardToast && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900/40 shadow-sm">
          <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5">
            <Icon name="forward" className="w-3.5 h-3.5" /> {t('chat.forwarded')}
          </p>
        </div>
      )}

      {forwardContent !== null && (
        <Modal onClose={() => setForwardContent(null)} title={t('chat.forward.title')}>
          <div>
            {conversations.length === 0 && groups.filter(g => g.groupId !== groupId && !g.removed && !g.unconfirmed).length === 0 && (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">{t('chat.forward.empty')}</p>
            )}

            {groups.filter(g => g.groupId !== groupId && !g.removed && !g.unconfirmed).length > 0 && (
              <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t('chat.section.groups')}</p>
            )}
            {groups.filter(g => g.groupId !== groupId && !g.removed && !g.unconfirmed).map(g => (
              <button
                key={g.groupId}
                onClick={() => handleForwardToGroup(g.groupId)}
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors text-left"
              >
                <span className="w-8 h-8 rounded-full bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                  <Icon name="contacts" className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{g.name}</span>
              </button>
            ))}

            {conversations.length > 0 && (
              <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t('chat.contacts.title')}</p>
            )}
            {conversations.map(conv => {
              const p = getProfile(conv.contactPubkey)
              const name = resolveDisplayName(getNickname(conv.contactPubkey), p, conv.contactPubkey)
              return (
                <button
                  key={conv.contactPubkey}
                  onClick={() => handleForwardToContact(conv.contactPubkey)}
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
          conversationId={groupId}
          loadedMessages={msgs}
          onClose={() => setShowMediaGallery(false)}
          onJumpToMessage={jumpAndHighlight}
        />
      )}

      {profilePubkey && (
        <ProfileModal pubkey={profilePubkey} nostrClient={nostrClient} onClose={() => setProfilePubkey(null)} />
      )}
    </div>
  )
}
