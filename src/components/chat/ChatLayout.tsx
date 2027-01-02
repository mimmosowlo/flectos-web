import { Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { verifyEvent } from 'nostr-tools'
import { useAuthStore } from '../../store/authStore'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import { useBlockStore } from '../../store/blockStore'
import { useReactionStore } from '../../store/reactionStore'
import { contestoDiReazione, contestoGruppo } from '../../lib/chat/contestoReazione'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useEphemeralTimerStore, isValidEphemeralSeconds } from '../../store/ephemeralTimerStore'
import { pullMuteList } from '../../lib/nostr/nip51Mute'
import { pullContactList } from '../../lib/nostr/nip51Contacts'
import { pullNicknames } from '../../lib/nostr/nip51Nicknames'
import { ensureRemoteDbKeyReady } from '../../lib/nostr/remoteDbKey'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'
import { revokeDecryptedMediaUrlIfUnused } from '../../lib/media/revokeIfUnused'
import { useNotificationStore } from '../../store/notificationStore'
import { NostrClient } from '../../lib/nostr/client'
import { registerBlossomServerFetcher } from '../../lib/nostr/blossomFallback'
import { unwrapGiftWrapAny, createGiftWrapsAny, createRecipientOnlyGiftWrapAny } from '../../lib/nostr/nip17'
import { useCallStore } from '../../store/callStore'
import {
  KIND_CALL_MISSED_TRACE,
  MISSED_TRACE_NOTIFY_MAX_AGE_SEC,
  buildMissedCallTraceContent,
  parseMissedCallTrace,
  type CallRecord,
} from '../../lib/calls/callHistory'
import { conversationActivityAt, countUnreadCallsTab } from '../../lib/calls/callConversations'
import { isIncomingMissedCall } from '../../lib/calls/callLabels'
import { registerRehydrate } from '../../lib/crypto/dbKeyEvents'
import {
  configureCallHistorySync,
  clearCallHistorySyncState,
  handleRemoteCallHistoryEvent,
  isCallClearedForPeer,
  pullCallHistoryOnce,
  schedulePushCallHistory,
} from '../../lib/calls/callHistorySync'
import { primeRingtone } from '../../lib/calls/ringtone'
import { IncomingCallModal } from './IncomingCallModal'
import { RelayBlockedModal } from './RelayBlockedModal'
import { CallOverlay } from './CallOverlay'
import { subscribeInbox, reconcileInboxMembership, inboxRelayUrl } from '../../lib/nostr/inbox'
import { getSigner, isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { decryptGroupMessage, parseGroupContent, parseGroupControl } from '../../lib/nostr/nip17Group'
import { addMember, removeMember } from '../../lib/nostr/groupService'
import { isGroupSignerTimestampError } from '../../lib/nostr/groupSigning'
import { evaluateIncomingGroupKey } from '../../lib/nostr/groupKeyTrust'
import {
  evaluateGroupSender,
  planInviteBootstrap,
  canApplyRosterUpdate,
} from '../../lib/nostr/groupMembershipTrust'
import { useContactsStore } from '../../store/contactsStore'
import { stagePendingRoster, withGroupMutation } from '../../lib/nostr/groupConsent'
import { watchPushRelaySnapshot } from '../../lib/push/pushClient'
import { useDeclinedGroupInvitesStore } from '../../store/declinedGroupInvitesStore'
import { useHiddenMessagesStore } from '../../store/hiddenMessagesStore'
import { usePinnedMessagesStore } from '../../store/pinnedMessagesStore'

/**
 * Eliminato in locale su questa identità? Si controllano ENTRAMBI gli id.
 *
 * Serve davvero: i PROPRI messaggi di gruppo si salvano all'invio con id = rumorId
 * (il mittente non conosce ancora l'id dei gift wrap, diverso per ogni
 * destinatario), mentre l'eco che torna dai relay arriva con l'id dell'evento.
 * Controllando solo msg.id il proprio messaggio riappariva al reload, mentre
 * quello altrui, che ha un id solo, restava nascosto.
 */
function isNascosto(owner: string, id: string, rumorId?: string): boolean {
  const { isHidden } = useHiddenMessagesStore.getState()
  return isHidden(owner, id) || (!!rumorId && isHidden(owner, rumorId))
}
import { useReplaceableSyncStore, groupReplaceableKey } from '../../store/replaceableSyncStore'
import { RelayMonitor } from '../../lib/nostr/relayMonitor'
import { RelayRecovery, relayGiu } from '../../lib/nostr/relayRecovery'
import { ritrasmetti, daRitrasmettere } from '../../lib/chat/ritrasmissione'
import { messaggiGruppoInCoda, ripubblicaGruppo, rimuoviDallaCodaGruppi } from '../../lib/chat/ritrasmissioneGruppi'
import {
  saveMessage, getConversationSummary, subscribeDeletedPreview, getConversationSummaries, getMessageById,
  getMessageByRumorId, getPendingRepliesForRumorId, deleteMessageById,
  getAllGroups, getMembersForGroup, getCurrentGroupKey, getAllGroupKeys,
  getGroupById, upsertGroup, upsertGroupMembers, replaceGroupMembers, upsertGroupKey,
  removeGroupMember, getFailedMessagePage,
  getPendingGroupInvites, upsertPendingGroupInvite, deletePendingGroupInvite,
  deletePendingGroupInvitesForGroup, upsertMergedCallRecord,
  getAllCalls, getLastOwnMessageTimestamps, subscribeCallsChanged, getAllReactions,
  type ConversationSummary
} from '../../lib/db/database'
import { showMessageNotification, showMissedCallNotification, shortPubkey } from '../../lib/notifications/notificationManager'
import { consumePendingInvitePubkey } from '../../lib/invite/pendingInvite'
import { driveAvailable } from '../../lib/drive/driveService'
import { useIncomingShareStore } from '../../store/incomingShareStore'
import { ShareTargetModal } from './ShareTargetModal'
import { useAutoBackup } from '../../hooks/useAutoBackup'
import { usePresence } from '../../hooks/usePresence'
import { useNavigate } from 'react-router'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { ConversationList } from './ConversationList'
const CallsList = lazy(() => import('./CallsList').then((m) => ({ default: m.CallsList })))
const NewCallModal = lazy(() => import('./NewCallModal').then((m) => ({ default: m.NewCallModal })))
import { ChatWindow } from './ChatWindow'
import { GroupChatWindow } from './GroupChatWindow'
import { NewChatModal } from './NewChatModal'
import { ContactsPanel } from './ContactsPanel'
import { IdentityPanel } from '../auth/IdentityPanel'
import { Nip05Page } from '../nip05/Nip05Page'
const SettingsPanel = lazy(() => import('../settings/SettingsPanel').then((m) => ({ default: m.SettingsPanel })))
import { useTranslation } from '../../i18n'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { QuickSwitcherModal } from './QuickSwitcherModal'
import { SearchPanel } from '../search/SearchPanel'
import { Icon } from '../ui/Icon'
import { RelayStatusBar, MobileOfflineBanner } from '../ui/RelayStatusBar'
import { RestoreKeyBanner } from '../auth/RestoreKeyBanner'
import { InstallBanner } from '../ui/InstallBanner'
import { NotificationBanner } from '../ui/NotificationBanner'
import { InboxQuotaNotice } from '../inbox/InboxQuotaNotice'
import { AtRestQueueNotice } from '../settings/AtRestQueueNotice'
import { useNotifications } from '../../hooks/useNotifications'
import { useProfileStore } from '../../store/profileStore'
import { verifyPendingNip05, fetchAndStoreProfile } from '../../lib/nostr/profile'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName } from '../../lib/displayName'
import { Avatar } from '../ui/Avatar'
import { useThemeStore } from '../../store/themeStore'
import { classifyMediaType } from '../../lib/media/mediaCrypto'
import type { Event } from 'nostr-tools'
import type { DecryptedMessage, GroupMember, GroupRole, GroupKey, PendingGroupInvite } from '../../types/nostr'

const SIDEBAR_WIDTH_KEY = 'flectos:sidebar-width'
const SIDEBAR_MIN = 260
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 320

function clampSidebarWidth(value: number): number {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value)))
}

function readSavedSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY)
    if (!raw) return SIDEBAR_DEFAULT
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed)) return SIDEBAR_DEFAULT
    return clampSidebarWidth(parsed)
  } catch {
    return SIDEBAR_DEFAULT
  }
}

export function ChatLayout() {
  const { t } = useTranslation()
  useAutoBackup() // Fase 2: conta le modifiche + valuta l'auto-backup (opt-in)
  const navigate = useNavigate()
  const { publicKey, hasKey, loginMethod, needsPrivateKey } = useAuthStore()
  const relays = useRelayStore((s) => s.relays)
  const pushAllAccounts = useSettingsStore((s) => s.pushAllAccounts)
  useEffect(() => {
    if (!publicKey || !loginMethod || needsPrivateKey || (!hasKey && !isRemoteLogin(loginMethod))) return
    return watchPushRelaySnapshot(publicKey, loginMethod, !pushAllAccounts)
  }, [publicKey, loginMethod, hasKey, needsPrivateKey, pushAllAccounts])
  const {
    addMessage, updateMessage, setConversations, activeConversation, conversations,
    setActiveConversation, clearActiveConversation, upsertConversation,
    markConversationRead
  } = useChatStore()
  const {
    activeGroup, setActiveGroup, addGroup, updateGroup, addGroupMessage,
    upsertGroupConversation, markGroupRead, setGroupKey,
    addJoinRequest, addPendingGroupInvite, removePendingGroupInvite, removePendingGroupInvitesForGroup,
    setPendingGroupInvites
  } = useGroupStore()
  const { setStatus, clearAll } = useRelayStatusStore()
  const { enabled: notificationsEnabled } = useNotificationStore()
  const callError = useCallStore((s) => s.error)
  const callStatus = useCallStore((s) => s.status)
  const callDirection = useCallStore((s) => s.direction)
  const callPeerPubkey = useCallStore((s) => s.peerPubkey)
  const dismissCallError = useCallStore((s) => s.dismissError)
  const callOverlayVisible =
    callPeerPubkey != null &&
    (callStatus === 'connecting' || callStatus === 'connected' || (callStatus === 'offering' && callDirection === 'out'))
  useNotifications() // sincronizza permissionStatus da Notification.permission ad ogni mount

  const clientRef = useRef<NostrClient | null>(null)
  const subRef = useRef<{ close: () => void } | null>(null)
  const groupSubRef = useRef<{ close: () => void } | null>(null)
  const callSubRef = useRef<{ close: () => void } | null>(null)
  const callHistorySubRef = useRef<{ close: () => void } | null>(null)
  const monitorRef = useRef<RelayMonitor | null>(null)
  // Traccia l'identità attiva per resettare gli store in-memory quando cambia
  // (switch multi-account / logout), vedi effetto subscription.
  const prevPubkeyRef = useRef<string | undefined>(undefined)

  // S31 FIX RICEZIONE LIVE: onEvent come ref stabile invece di useCallback.
  // Problema precedente: useCallback ricreava onEvent quando cambiavano le sue
  // dipendenze (notificationsEnabled, addMessage, ecc.), ma il useEffect non aveva
  // onEvent nelle sue deps (rimossa in S17 per evitare loop) → la subscription
  // continuava a chiamare la versione stale con closure obsoleta → messaggi live
  // non elaborati correttamente finché non si ricaricava la pagina.
  // Soluzione: ref aggiornato ad ogni render, wrapper stabile passato alla subscription.
  const onEventRef = useRef<(event: Event) => void>(() => {})
  // Buffer dei kind:1060 arrivati prima della rispettiva group key: vengono
  // riprocessati (replay in onEvent) appena la chiave viene salvata, invece di
  // essere persi per sempre.
  const pendingGroupEventsRef = useRef<Map<string, Event[]>>(new Map())
  const onEventStable = useRef((event: Event) => onEventRef.current(event)).current

  // Bufferizza un evento di gruppo in attesa di un prerequisito (chiave o member
  // list): verrà riprocessato da flushPendingGroupEvents. Dedup per event.id.
  // Il buffer è LIMITATO (fix #16, memory-DoS): senza cap, un mittente ostile
  // poteva crescerlo all'infinito con kind:1060 su groupId la cui member list o
  // chiave non arriverà mai. Due limiti: per-gruppo (oltre il quale si scarta il
  // più vecchio, tenendo i recenti) e totale (oltre il quale si scarta il nuovo
  //, un attaccante può usare infiniti groupId diversi, il solo cap per-gruppo
  // non basta). Il caso legittimo (eventi in attesa di chiave/lista) resta
  // nell'ordine delle decine, i cap sono molto più larghi.
  const MAX_PENDING_PER_GROUP = 200
  const MAX_PENDING_TOTAL = 2000
  const bufferPendingGroupEvent = (groupId: string, event: Event) => {
    const buf = pendingGroupEventsRef.current
    const list = buf.get(groupId) ?? []
    if (list.some(e => e.id === event.id)) return
    if (list.length >= MAX_PENDING_PER_GROUP) {
      list.shift()
      console.debug('[onEvent] buffer gruppo pieno, scartato l\'evento più vecchio:', groupId.slice(0, 8))
    } else {
      let total = 0
      for (const l of buf.values()) total += l.length
      if (total >= MAX_PENDING_TOTAL) {
        console.debug('[onEvent] buffer gruppi totale al cap, evento scartato:', groupId.slice(0, 8))
        return
      }
    }
    list.push(event)
    buf.set(groupId, list)
  }

  // Riprocessa gli eventi bufferizzati per il gruppo (replay in onEvent): chiamata
  // quando arriva la group key OPPURE la member list (39101 / group_invite /
  // accettazione invito), i due prerequisiti per valutare un evento di gruppo.
  const flushPendingGroupEvents = (groupId: string) => {
    const buffered = pendingGroupEventsRef.current.get(groupId)
    if (buffered?.length) {
      pendingGroupEventsRef.current.delete(groupId)
      buffered.forEach(e => onEventRef.current(e))
    }
  }

  useEffect(() => useReplaceableSyncStore.persist.onFinishHydration(() => {
    if (!useReplaceableSyncStore.getState().isReady()) return
    for (const groupId of pendingGroupEventsRef.current.keys()) flushPendingGroupEvents(groupId)
  }), []) // il callback legge gli handler correnti tramite onEventRef

  // Il consenso può adottare un roster che include mittenti finora sconosciuti.
  // Riprocessa solo dopo l'aggiornamento DB/store: il gate rivaluta la lista finale.
  useEffect(() => useGroupStore.subscribe((state, previous) => {
    if (useAuthStore.getState().publicKey !== publicKey) return
    for (const group of state.groups) {
      if (!group.unconfirmed && previous.groups.some(g => g.groupId === group.groupId && g.unconfirmed)) {
        flushPendingGroupEvents(group.groupId)
      }
    }
  }), [publicKey]) // il replay usa l'handler corrente tramite onEventRef

  // Persiste una group key ACCETTATA (verdetto di groupKeyTrust o consenso
  // esplicito dall'UI) e, se il gruppo è sconosciuto in locale, lo crea con
  // mittente=admin e noi=member. Poi riprocessa gli eventi di gruppo bufferizzati
  // in attesa della chiave (DOPO la creazione: il 39101 valida contro i membri,
  // il 1060 decifra con la chiave appena salvata).
  const applyAcceptedGroupKey = async (
    keyRecord: GroupKey,
    senderPubkey: string,
    meta: { groupName?: string; access?: string },
    // Admin reale del gruppo. Di norma = senderPubkey (chi ha inviato la chiave).
    // Ma per una SELF-COPY (accettazione propagata da un nostro altro dispositivo)
    // il senderPubkey siamo NOI: registrarci come admin darebbe "1 membro" finché
    // non arriva il kind:39101. Il vero admin viaggia allora nel payload.
    adminPubkey?: string
  ) => {
    await upsertGroupKey(keyRecord)
    setGroupKey(keyRecord)
    const existing = await getGroupById(keyRecord.groupId)
    if (!existing && publicKey) {
      const now = Math.floor(Date.now() / 1000)
      const admin = adminPubkey && /^[0-9a-f]{64}$/.test(adminPubkey) ? adminPubkey : senderPubkey
      const groupRecord = {
        groupId: keyRecord.groupId,
        name: meta.groupName ?? keyRecord.groupId.slice(0, 8),
        groupType: 'large' as const,
        // Accesso reale dal payload (retrocompat: invito vecchio senza campo → 'closed').
        access: meta.access === 'open' ? 'open' as const : 'closed' as const,
        myRole: 'member' as const,
        // Conosciamo solo chi ci ha mandato la chiave e noi stessi: la lista
        // completa arriva col kind:39101 (vedi sotto). Fino ad allora i messaggi
        // degli altri membri vanno messi in attesa, non rifiutati.
        membersProvisional: true,
        createdAt: now, lastMessageAt: now, unreadCount: 0
      }
      await upsertGroup(groupRecord)
      // Registra ANCHE l'admin (chi ha inviato il group_key): senza, il membro
      // conosce solo sé stesso e non può validare la lista membri kind:39101
      // (che accetta solo se dall'admin). La lista completa arriva poi col 39101.
      // `admin` ≠ noi anche nella self-copy → conteggio corretto ("2 membri").
      const members = admin === publicKey
        ? [{ groupId: keyRecord.groupId, pubkey: publicKey, role: 'member' as const, addedAt: now }]
        : [
            { groupId: keyRecord.groupId, pubkey: admin, role: 'admin' as const, addedAt: now },
            { groupId: keyRecord.groupId, pubkey: publicKey, role: 'member' as const, addedAt: now }
          ]
      await upsertGroupMembers(members)
      addGroup({ ...groupRecord, members: members.map(m => ({ pubkey: m.pubkey, role: m.role })) })
    }
    // Il gruppo è ora nostro: qualsiasi invito pendente per esso non ha più senso.
    // Serve soprattutto sugli ALTRI dispositivi, dove il gruppo entra via self-copy
    // (vedi handleAcceptGroupInvite): senza questo l'invito dell'invitante -
    // ancora sui relay, resterebbe visibile lì anche dopo l'accettazione altrove.
    await deletePendingGroupInvitesForGroup(keyRecord.groupId)
    removePendingGroupInvitesForGroup(keyRecord.groupId)
    flushPendingGroupEvents(keyRecord.groupId)
  }

  // Consenso esplicito dall'UI (sezione inviti della lista conversazioni).
  // Accetta: salva chiave + crea il gruppo come da flusso precedente. Se il
  // gruppo è entrato nel frattempo (altro invito accettato, self-copy), la chiave
  // ripassa da evaluateIncomingGroupKey, le regole anti-overwrite restano valide.
  const handleAcceptGroupInvite = async (invite: PendingGroupInvite) => {
    if (!publicKey) return
    // Accettare un invito è un re-join esplicito: azzera l'eventuale tombstone
    // di "uscita" (stesso gesto di GroupJoinPage).
    useLeftGroupsStore.getState().clearLeft(publicKey, invite.groupId)
    const existing = await getGroupById(invite.groupId)
    let accept = true
    if (existing) {
      const knownKeys = await getAllGroupKeys(invite.groupId)
      const localMembers = await getMembersForGroup(invite.groupId)
      const verdict = evaluateIncomingGroupKey(invite, invite.senderPubkey, {
        groupExists: true,
        groupType: existing.groupType,
        groupConfirmed: !existing.unconfirmed,
        senderIsAdmin: localMembers.some(m => m.pubkey === invite.senderPubkey && m.role === 'admin'),
        knownKeyVersions: knownKeys.map(k => k.keyVersion),
        myPubkey: publicKey
      })
      accept = verdict.outcome === 'accept'
    }
    if (accept) {
      await applyAcceptedGroupKey(
        { groupId: invite.groupId, keyVersion: invite.keyVersion, keyHex: invite.keyHex },
        invite.senderPubkey,
        { groupName: invite.groupName, access: invite.access }
      )
      // Propaga l'accettazione agli ALTRI dispositivi: pubblica una self-copy del
      // group_key (gift wrap kind:1059 indirizzato a noi stessi). Sugli altri
      // device il seal è firmato dalla NOSTRA chiave → evaluateIncomingGroupKey la
      // tratta come self-copy e crea il gruppo senza mostrare di nuovo l'invito
      // (che altrimenti si ripresenta: il group_key dell'invitante resta sui
      // relay). Best-effort: se la pubblicazione fallisce l'accettazione locale
      // resta valida, il gruppo semplicemente non si propaga finché non si
      // ridistribuisce una chiave. Stesso canale delle self-copy di create/addMember.
      if (loginMethod && clientRef.current) {
        try {
          const keyPayload = JSON.stringify({
            type: 'group_key', groupId: invite.groupId, keyHex: invite.keyHex,
            keyVersion: invite.keyVersion, groupName: invite.groupName, access: invite.access,
            // Admin reale (l'invitante): sull'altro dispositivo il mittente della
            // self-copy siamo noi, così evita di registrarci come admin ("1 membro").
            admin: invite.senderPubkey
          })
          const { toSelf } = await createGiftWrapsAny(keyPayload, publicKey, publicKey, loginMethod)
          await clientRef.current.publish(toSelf)
        } catch (e) {
          console.warn('[invite] self-copy del group_key non pubblicata (accettazione locale comunque valida):', e)
        }
      }
    }
    await deletePendingGroupInvite(invite.groupId, invite.senderPubkey)
    removePendingGroupInvite(invite.groupId, invite.senderPubkey)
  }

  // Rifiuta: scarta l'invito e segna la coppia gruppo+mittente come rifiutata -
  // il gift wrap resta sui relay e verrebbe ri-consegnato ad ogni reload, senza
  // il tombstone l'invito riapparirebbe in loop.
  const handleDeclineGroupInvite = async (invite: PendingGroupInvite) => {
    if (!publicKey) return
    useDeclinedGroupInvitesStore.getState().markDeclined(publicKey, invite.groupId, invite.senderPubkey)
    await deletePendingGroupInvite(invite.groupId, invite.senderPubkey)
    removePendingGroupInvite(invite.groupId, invite.senderPubkey)
  }

  // Fase 4, riconciliazione all'avvio: l'entitlement inbox è server-side (per-pubkey)
  // ma `dmRelayExtras` è locale. Su un nuovo dispositivo va popolato qui, altrimenti
  // l'inbox non compare nella lista relay e il reader non parte finché non si aprono
  // le Impostazioni. Aggiunge/toglie l'inbox dai dmRelayExtras secondo l'entitlement.
  // `needsPrivateKey` fra le dipendenze: dopo un reload la pagina si riapre con
  // la pubkey ma senza chiave, e la verifica dell'entitlement e' firmata
  // (NIP-98), partire subito significa fallire e non ritentare mai piu'.
  useEffect(() => {
    if (needsPrivateKey) return
    if (publicKey && loginMethod) void reconcileInboxMembership(publicKey, loginMethod)
  }, [publicKey, loginMethod, needsPrivateKey])

  // Se l'inbox è tra i dmRelayExtras (⟺ attivo, popolato dal reconcile), leggi i gift
  // wrap conservati facendo NIP-42 AUTH e passali alla stessa pipeline (onEventStable).
  // `dmExtrasKey` cambia quando il reconcile aggiunge/toglie l'inbox → l'effetto
  // riparte SENZA reload, così il reader si connette subito dopo l'acquisto.
  const dmExtrasKey = useSettingsStore((s) => s.dmRelayExtras.join('|'))
  useEffect(() => {
    if (!publicKey || !loginMethod) return
    // Non connettersi prima di avere la chiave: l'inbox richiede AUTH NIP-42, e
    // la sfida arriva UNA volta sola all'apertura della WebSocket. Partendo
    // pre-sblocco la firma falliva, la connessione restava aperta e muta, e
    // `needsPrivateKey` non era fra le dipendenze, quindi lo sblocco non la
    // faceva ripartire. Risultato: dopo ogni reload l'inbox restava gialla e
    // i gift wrap conservati non venivano mai richiesti.
    if (needsPrivateKey) return
    if (!useSettingsStore.getState().dmRelayExtras.includes(inboxRelayUrl(publicKey))) return
    const stop = subscribeInbox(
      publicKey,
      loginMethod,
      onEventStable,
      (event) => {
        void useCallStore.getState().handleWrap(event)
      },
      (event) => {
        void handleRemoteCallHistoryEvent(event)
      },
    )
    return () => stop()
  }, [publicKey, loginMethod, onEventStable, dmExtrasKey, needsPrivateKey])

  // #7: quando gli avatar esterni passano a ON (o all'avvio se già ON), verifica
  // i NIP-05 dei profili in cache non ancora tentati (il gate in doFetch copre
  // solo i fetch NUOVI; i profili già presi con l'opzione OFF resterebbero senza
  // spunta fino allo scadere del TTL).
  const showExternalAvatars = useSettingsStore((s) => s.showExternalAvatars)
  useEffect(() => {
    if (showExternalAvatars) verifyPendingNip05()
  }, [showExternalAvatars])

  const [showNewChat, setShowNewChat] = useState(false)
  const [newChatInitialInput, setNewChatInitialInput] = useState('')
  const pendingShare = useIncomingShareStore((s) => s.pendingPick)
  const pendingContactShare = useIncomingShareStore((s) => s.pendingContactInput)
  const [showAccountMenu, setShowAccountMenu] = useState(false)
  const accountMenuPresence = usePresence(showAccountMenu, 120)
  const [groupSignerErrorOwner, setGroupSignerErrorOwner] = useState<string | null>(null)
  useEffect(() => { setGroupSignerErrorOwner(null) }, [publicKey])
  const accountRef = useRef<HTMLDivElement>(null)
  const { theme, toggleTheme } = useThemeStore()
  // Profilo/nome propri per il trigger "account" nell'header sidebar.
  const ownProfile = useProfileStore((s) => (publicKey ? s.profiles[publicKey] : undefined))
  const ownName = publicKey
    ? resolveDisplayName(null, ownProfile ?? null, publicKey)
    : t('auth.identity.title')
  const [showIdentity, setShowIdentity] = useState(false)
  // History pages may evict the former last row. Repair a deleted sidebar
  // preview from its persisted summary while retaining the session's read badge.
  useEffect(()=> {
    let active=true
    const requests=new Map<string,number>()
    const queued=new Map<string,Set<string>>()
    let timer:ReturnType<typeof setTimeout>|undefined
    const stop=subscribeDeletedPreview((id,deletedId)=> {
      if (!useChatStore.getState().conversations.some(c=>c.contactPubkey===id)) return
      const deleted=queued.get(id) ?? new Set<string>();deleted.add(deletedId);queued.set(id,deleted)
      requests.set(id,(requests.get(id) ?? 0)+1)
      clearTimeout(timer)
      timer=setTimeout(()=> {
        const batch=[...queued];queued.clear()
        for(const [id,deleted] of batch) {
          const token=requests.get(id)
          void getConversationSummary(id).then(summary=> {
            if (!active || useAuthStore.getState().publicKey!==publicKey || requests.get(id)!==token) return
            useChatStore.setState(state => {
              const next = state.conversations.flatMap(c => {
                if (c.contactPubkey !== id) return [c]
                if (c.lastMessage && !deleted.has(c.lastMessage.id) && summary && c.lastMessage.createdAt > summary.lastMessage.createdAt) return [c]
                if (!summary?.lastMessage && !c.lastCall) return []
                const unreadMessageCount = Math.min(
                  c.unreadMessageCount ?? Math.max(0, c.unreadCount - (c.unreadCallCount ?? 0)),
                  summary?.unreadCount ?? 0,
                )
                const unreadCallCount = c.unreadCallCount ?? 0
                return [{
                  ...c,
                  lastMessage: summary?.lastMessage,
                  unreadMessageCount,
                  unreadCallCount,
                  unreadCount: unreadMessageCount + unreadCallCount,
                  hasOwnMessage: summary?.hasOwnMessage ?? false,
                }]
              })
              next.sort((a, b) => conversationActivityAt(b) - conversationActivityAt(a))
              return { conversations: next }
            })
          }).catch(()=>{})
        }
      },0)
    })
    return ()=>{active=false;clearTimeout(timer);queued.clear();stop()}
  },[publicKey])

  const [showNip05, setShowNip05] = useState(false)
  const [showContacts, setShowContacts] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showSidebar, setShowSidebar] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState<number>(readSavedSidebarWidth)
  const [isResizingSidebar, setIsResizingSidebar] = useState(false)
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const sidebarDragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => { sidebarDragCleanupRef.current?.() }, [])
  const [showSearch, setShowSearch] = useState(false)
  const [sidebarTab, setSidebarTab] = useState<'chats' | 'calls'>('chats')
  const [showNewCall, setShowNewCall] = useState(false)
  const [allCalls, setAllCalls] = useState<CallRecord[]>([])
  const allCallsRef = useRef<CallRecord[]>([])
  const lastOwnMessageAtRef = useRef<Record<string, number>>({})
  const [lastOwnMsgVersion, setLastOwnMsgVersion] = useState(0)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const callsTabSeenByOwner = useConversationPrefsStore((s) => s.callsTabSeenAt)
  const chatCallsReadByOwner = useConversationPrefsStore((s) => s.chatCallsReadAt)
  const [initialUnreadCount, setInitialUnreadCount] = useState(0)
  const [scrollToMessageId, setScrollToMessageId] = useState<string | null>(null)

  useEffect(() => {
    allCallsRef.current = allCalls
  }, [allCalls])

  useEffect(() => {
    lastOwnMessageAtRef.current = {}
    setLastOwnMsgVersion((v) => v + 1)
    allCallsRef.current = []
    setAllCalls([])
    setSidebarTab('chats')
    setShowNewCall(false)
    if (!publicKey) return
    let cancelled = false
    const reload = () => {
      void getAllCalls()
        .then((rows) => {
          if (!cancelled && useAuthStore.getState().publicKey === publicKey) {
            allCallsRef.current = rows
            setAllCalls(rows)
          }
        })
        .catch(() => {})
      void getAllReactions()
        .then((rows) => {
          if (!cancelled && useAuthStore.getState().publicKey === publicKey) {
            useReactionStore.getState().hydrate(rows)
          }
        })
        .catch(() => {})
    }
    reload()
    const unsubCalls = subscribeCallsChanged(reload)
    const unsubRehydrate = registerRehydrate(reload)
    return () => {
      cancelled = true
      unsubCalls()
      unsubRehydrate()
    }
  }, [publicKey])

  useEffect(() => {
    if (!publicKey) return
    let changed = false
    for (const conv of conversations) {
      if (conv.lastMessage?.isOwn) {
        const peer = conv.contactPubkey.toLowerCase()
        const prev = lastOwnMessageAtRef.current[peer] ?? 0
        if (conv.lastMessage.createdAt > prev) {
          lastOwnMessageAtRef.current[peer] = conv.lastMessage.createdAt
          changed = true
        }
      }
    }
    if (changed) setLastOwnMsgVersion((v) => v + 1)
  }, [publicKey, conversations])

  useEffect(() => {
    if (!publicKey) return
    const readAtByPeer = chatCallsReadByOwner?.[publicKey] ?? {}
    if (activeConversation) {
      const peer = activeConversation.toLowerCase()
      let maxMissedAt = 0
      for (const c of allCalls) {
        if (c.peerPubkey.toLowerCase() === peer && isIncomingMissedCall(c) && c.startedAt > maxMissedAt) {
          maxMissedAt = c.startedAt
        }
      }
      if (maxMissedAt > (readAtByPeer[peer] ?? 0)) {
        useConversationPrefsStore.getState().markChatCallsRead(publicKey, peer, maxMissedAt)
      }
    }
    useChatStore.getState().syncCalls(allCalls, {
      readAtByPeer,
      lastOwnMessageAtByPeer: lastOwnMessageAtRef.current,
    })
  }, [publicKey, allCalls, chatCallsReadByOwner, activeConversation, lastOwnMsgVersion])

  useEffect(() => {
    if (!publicKey || sidebarTab !== 'calls') return
    let maxStartedAt = Math.floor(Date.now() / 1000)
    for (const c of allCalls) {
      if (c.startedAt > maxStartedAt) maxStartedAt = c.startedAt
    }
    useConversationPrefsStore.getState().markCallsTabSeen(publicKey, maxStartedAt)
  }, [publicKey, sidebarTab, allCalls])

  const unreadCallsTabCount = useMemo(() => {
    if (!publicKey) return 0
    return countUnreadCallsTab(allCalls, {
      callsTabSeenAt: callsTabSeenByOwner?.[publicKey] ?? 0,
      readAtByPeer: chatCallsReadByOwner?.[publicKey] ?? {},
      lastOwnMessageAtByPeer: lastOwnMessageAtRef.current,
      blocked: blockedByOwner[publicKey] ?? [],
    })
  }, [publicKey, allCalls, callsTabSeenByOwner, chatCallsReadByOwner, blockedByOwner, lastOwnMsgVersion])

  // Chiude il menu account cliccando fuori.
  useEffect(() => {
    if (!showAccountMenu) return
    const h = (e: MouseEvent) => { if (accountRef.current && !accountRef.current.contains(e.target as Node)) setShowAccountMenu(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [showAccountMenu])

  // Sessione 27: click sulla notifica → naviga alla conversazione
  // handler: EventListener evita il conflitto di tipo tra nostr-tools Event e DOM Event (TS2352/TS2769 fix)
  // Il doppio cast via unknown è necessario perché TypeScript non permette la conversione diretta
  // da nostr-tools Event a CustomEvent DOM.
  useEffect(() => {
    const handler: EventListener = (e) => {
      const { conversationId } = (e as unknown as CustomEvent<{ conversationId: string }>).detail
      // UUID → apre un gruppo (groupId è un UUID v4)
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(conversationId)) {
        clearActiveConversation()
        setActiveGroup(conversationId)
        markGroupRead(conversationId)
        setShowSidebar(false)
        return
      }
      // Fix SEC-11: valida che conversationId sia una pubkey hex valida prima
      // di aggiornare lo stato, previene injection via CustomEvent da script esterni.
      if (!/^[0-9a-f]{64}$/.test(conversationId)) return
      const conv = useChatStore.getState().conversations.find(c => c.contactPubkey === conversationId)
      setInitialUnreadCount(conv?.unreadCount ?? 0)
      setActiveConversation(conversationId)
      setShowSidebar(false)
    }
    window.addEventListener('nostr:open-conversation', handler)
    return () => window.removeEventListener('nostr:open-conversation', handler)
  }, [setActiveConversation])

  // Apri automaticamente la chat arrivata da un link personale di invito (/c/<npub>).
  useEffect(() => {
    const invited = consumePendingInvitePubkey()
    if (!invited) return
    setActiveGroup(null)
    setActiveConversation(invited)
    setShowSidebar(false)
  }, [setActiveConversation, setActiveGroup])

  // Web Share Target: carica eventuale payload pendente in IndexedDB e ascolta
  // notifiche dal Service Worker quando la PWA è già aperta.
  useEffect(() => {
    if (needsPrivateKey) return
    void useIncomingShareStore.getState().loadFromDb()
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | undefined
      if (data?.type !== 'incoming-share') return
      void useIncomingShareStore.getState().loadFromDb()
    }
    navigator.serviceWorker.addEventListener('message', onSwMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage)
  }, [needsPrivateKey, publicKey])

  // Contatto/invito arrivato tramite Share Target: apre "Nuova chat" precompilato.
  useEffect(() => {
    if (!pendingContactShare || needsPrivateKey) return
    const value = useIncomingShareStore.getState().consumeContactInput()
    if (!value) return
    setNewChatInitialInput(value)
    setShowNewChat(true)
  }, [pendingContactShare, needsPrivateKey])

  // Aggiorna il ref ad ogni render, vede sempre lo state corrente
  onEventRef.current = async (event: Event) => {
    const isCurrentEventIdentity = () => useAuthStore.getState().publicKey === publicKey
    if (!isCurrentEventIdentity()) return
    if (!hasKey && !isRemoteLogin(loginMethod ?? 'generated')) {
      console.warn('[onEvent] nessuna chiave disponibile, evento ignorato')
      return
    }
    try {
      // --- kind:1060 (messaggio gruppo Tipo B) ---
      if (event.kind === 1060) {
        if (!verifyEvent(event)) {
          console.warn('[onEvent] evento non verificato, scartato:', event.kind)
          return
        }
        const groupId = event.tags.find(t => t[0] === 'g')?.[1]
        if (!groupId) return
        const knownGroup = await getGroupById(groupId)
        if (knownGroup && knownGroup.groupType !== 'large') return
        if (knownGroup?.unconfirmed) {
          bufferPendingGroupEvent(groupId, event)
          return
        }
        // NIP-40: scadenza dell'evento kind:1060 (effimeri Tipo B). Già scaduto → scarta.
        const expTag1060 = event.tags.find(t => t[0] === 'expiration')?.[1]
        const expiresAt1060 = expTag1060 && /^\d+$/.test(expTag1060) ? parseInt(expTag1060, 10) : undefined
        if (expiresAt1060 && expiresAt1060 <= Math.floor(Date.now() / 1000)) return
        // Tutte le versioni di chiave note per il gruppo. Dopo una rotazione i
        // messaggi vecchi sono cifrati con una versione precedente, quindi non
        // basta la chiave corrente: le proviamo tutte (dalla più recente).
        const keys = await getAllGroupKeys(groupId)
        if (keys.length === 0) {
          // Nessuna chiave ancora disponibile (il group_key DM kind:1059 arriva su
          // una sub separata e richiede l'unwrap, più lento). Bufferizza e
          // riprocessa quando la chiave viene salvata, invece di scartare.
          bufferPendingGroupEvent(groupId, event)
          return
        }
        const cached = await getMessageById(event.id)
        if (cached) return
        try {
          // Se l'evento dichiara la versione (tag ['v', n]) prova quella per prima.
          const taggedVer = Number(event.tags.find(t => t[0] === 'v')?.[1])
          const ordered = Number.isInteger(taggedVer)
            ? [...keys].sort((a, b) => (b.keyVersion === taggedVer ? 1 : 0) - (a.keyVersion === taggedVer ? 1 : 0))
            : keys
          let content: string | null = null
          for (const k of ordered) {
            try { content = decryptGroupMessage(event.content, k.keyHex); break } catch { /* prova la prossima versione */ }
          }
          if (content == null) throw new Error("nessuna versione di chiave decifra l'evento")

          // Trust della membership (fix F1): decifrare il kind:1060 prova solo il
          // POSSESSO di una group key, un ex-membro che ha conservato la vecchia
          // chiave potrebbe altrimenti scrivere nel gruppo per sempre (spam,
          // impersonificazione). Si accetta solo se event.pubkey è un membro
          // CORRENTE nella lista locale; i propri eventi sempre accettati.
          // Member list non ancora nota (vuota: i messaggi possono arrivare prima
          // del kind:39101) → NON scartare alla cieca: bufferizza come per gli
          // eventi in attesa di chiave e riprocessa all'arrivo della lista.
          // Trade-off voluto: i messaggi STORICI di un ex-membro (legittimi quando
          // era dentro) vengono scartati se la lista corrente non lo include più.
          const grpB = await getGroupById(groupId)
          const senderMembership = evaluateGroupSender(
            event.pubkey, await getMembersForGroup(groupId), publicKey, grpB?.membersProvisional
          )
          if (senderMembership === 'defer') {
            bufferPendingGroupEvent(groupId, event)
            return
          }
          if (senderMembership === 'reject') {
            console.debug('[onEvent] kind:1060 da mittente non membro, ignorato:', event.pubkey.slice(0, 8))
            return
          }

          // --- Controllo Tipo B: reazioni / delete / pin ---
          // Veicolati come kind:1060 con content = envelope di controllo. Intercettati
          // PRIMA di trattarli come messaggio. Il target è l'id del messaggio kind:1060.
          const ctrl = parseGroupControl(content)
          if (ctrl) {
            if (!publicKey) return
            if (ctrl.ctrl === 'reaction') {
              // FL-23: il contesto è il gruppo di questo controllo (tag `g` del kind:1060).
              if (ctrl.emoji) useReactionStore.getState().setReaction(ctrl.target, event.pubkey, ctrl.emoji, event.created_at, contestoGruppo(groupId))
            } else if (ctrl.ctrl === 'delete') {
              // Elimina per tutti: solo l'AUTORE del messaggio target può eliminarlo.
              const target = await getMessageById(ctrl.target)
              if (target && target.senderPubkey === event.pubkey) {
                if (target.mediaUrl) revokeDecryptedMediaUrlIfUnused(target.mediaUrl, new Set([target.id]))
                await deleteMessageById(target.id)
                useGroupStore.getState().removeGroupMessage(target.id)
              }
              useDeletedMessagesStore.getState().markDeleted(publicKey, ctrl.target, event.pubkey)
            } else if (ctrl.ctrl === 'pin') {
              if (!grpB || grpB.removed || grpB.unconfirmed) return
              usePinnedMessagesStore.getState().applyPin(
                publicKey, groupId, ctrl.target, ctrl.pinned, event.created_at, event.pubkey,
              )
            }
            return
          }

          // Tombstone Tipo B: un kind:1060 già eliminato dal suo autore non va
          // ri-mostrato quando i relay lo ri-consegnano (i messaggi Tipo B si
          // salvano con id=event.id, quindi il tombstone è keyed su event.id).
          // FL-37: il fatto è per (rumorId, deleter), non un vincitore: un kind:5
          // estraneo non spegne la soppressione di quello dell'autore.
          if (publicKey && useDeletedMessagesStore.getState().isDeletedBy(publicKey, event.id, event.pubkey)) {
            console.debug('[onEvent] kind:1060 eliminato (tombstone), ignorato:', event.id.slice(0, 8))
            return
          }

          const isOwn = event.pubkey === publicKey
          // Il content decifrato è testo semplice oppure l'envelope media
          // { url, file } (Tipo B): parseGroupContent li distingue.
          const parsed = parseGroupContent(content)
          const mediaFields: Partial<DecryptedMessage> = parsed.file
            ? {
                mediaUrl: parsed.url,
                mediaType: classifyMediaType(parsed.file.fileType),
                mediaKey: parsed.file.decryptionKey,
                mediaNonce: parsed.file.decryptionNonce,
                mediaHash: parsed.file.hash,
                mediaMime: parsed.file.fileType,
                mediaName: parsed.file.fileName,
                mediaSize: parsed.file.size,
              }
            : {}
          const msg: DecryptedMessage = {
            id: event.id,
            conversationId: groupId,
            groupId,
            senderPubkey: event.pubkey,
            content: parsed.text,
            ...mediaFields,
            createdAt: event.created_at,
            isOwn,
            expiresAt: expiresAt1060
          }
          // Eliminato in locale su questo dispositivo: il gift wrap resta sui relay e
          // senza questa guardia tornerebbe alla prima ri-consegna. Vedi
          // hiddenMessagesStore, e' una scelta locale, non un kind:5.
          if (publicKey && isNascosto(publicKey, msg.id, msg.rumorId)) return
          await saveMessage(msg)
          addGroupMessage(msg)
          upsertGroupConversation(msg)
          if (notificationsEnabled && !isOwn && !document.hasFocus()) {
            const grp = useGroupStore.getState().groups.find(g => g.groupId === groupId)
            const profile = useProfileStore.getState().getProfile(event.pubkey)
            const senderName = resolveDisplayName(useNicknameStore.getState().getNickname(event.pubkey), profile, event.pubkey)
            const preview = parsed.file ? t('chat.attachment') : parsed.text
            showMessageNotification({
              senderPubkey: event.pubkey,
              displayName: grp?.name ?? groupId.slice(0, 8),
              messagePreview: `${senderName}: ${preview}`,
              conversationId: groupId
            })
          }
        } catch {
          // Nessuna delle versioni di chiave note decifra l'evento: probabile
          // messaggio cifrato con una chiave che questo client non possiede
          // (es. evento di un membro rimosso, o group_key non ancora sincronizzato).
          console.warn('[onEvent] decrypt kind:1060 fallito con tutte le versioni di chiave', event.id.slice(0, 8))
        }
        return
      }

      // --- kind:39101 (lista membri gruppo Tipo B) ---
      // Evento addressable cifrato con la group key. Il membro che entra via
      // group_key ha inizialmente solo [admin, sé]: questa lista lo completa.
      if (event.kind === 39101) {
        if (!verifyEvent(event)) {
          console.warn('[onEvent] evento non verificato, scartato:', event.kind)
          return
        }
        const groupId = event.tags.find(t => t[0] === 'g')?.[1] ?? event.tags.find(t => t[0] === 'd')?.[1]
        if (!groupId) return
        await withGroupMutation(groupId, async () => {
          if (!isCurrentEventIdentity()) return
          const knownGroup = await getGroupById(groupId)
          if (knownGroup && (knownGroup.groupType !== 'large' || knownGroup.unconfirmed || knownGroup.removed)) return
          const keys = await getAllGroupKeys(groupId)
          if (keys.length === 0) {
            // Chiave non ancora disponibile: bufferizza come per i kind:1060 e
            // riprocessa quando arriva il group_key.
            bufferPendingGroupEvent(groupId, event)
            return
          }
          let json: string | null = null
          for (const k of keys) {
            try { json = decryptGroupMessage(event.content, k.keyHex); break } catch { /* prossima versione */ }
          }
          if (json == null) return
          try {
            const parsed = JSON.parse(json)
            if (!Array.isArray(parsed.members)) return
            // Applica la lista SOLO se il publisher è admin del gruppo (anti-spoofing:
            // un membro qualsiasi non può riscrivere la membership).
            const currentMembers = await getMembersForGroup(groupId)
            const isFromAdmin = currentMembers.some(m => m.pubkey.toLowerCase() === event.pubkey.toLowerCase() && m.role === 'admin')
            if (!isFromAdmin) return
            // Anti-rollback (fix F4): il 39101 è addressable/replaceable, un relay
            // può ri-servire una VECCHIA versione firmata (es. pre-rimozione) e il
            // client la ri-applicherebbe. Si adotta solo se più nuova dell'ultima
            // applicata per questa coppia gruppo+kind.
            const syncKey = groupReplaceableKey(groupId, 39101)
            const sync = useReplaceableSyncStore.getState()
            if (!sync.isReady()) { bufferPendingGroupEvent(groupId, event); return }
            if (!sync.shouldApply(syncKey, event.created_at)) return
            const members: GroupMember[] = parsed.members
              .filter((m: unknown): m is { pubkey: string; role?: string } =>
                !!m && typeof (m as { pubkey?: unknown }).pubkey === 'string' &&
                /^[0-9a-f]{64}$/i.test((m as { pubkey: string }).pubkey))
              .map((m: { pubkey: string; role?: string }) => ({ pubkey: m.pubkey.toLowerCase(), role: (m.role === 'admin' ? 'admin' : 'member') as GroupRole }))
            if (members.length === 0) return
            const now = Math.floor(Date.now() / 1000)
            // Replace-style (fix F2): la lista dell'admin è lo STATO COMPLETO, i
            // membri locali non confermati vengono rimossi, altrimenti una rimozione
            // non si propagherebbe mai (upsert è add-only).
            await replaceGroupMembers(groupId, members.map(m => ({ groupId, pubkey: m.pubkey, role: m.role, addedAt: now })))
            sync.markApplied(syncKey, event.created_at)
            // Lista confermata da un admin noto: il gate puo' smettere di mettere in
            // attesa e iniziare a rifiutare davvero chi non c'e'.
            const grp39101 = await getGroupById(groupId)
            if (grp39101?.membersProvisional) await upsertGroup({ ...grp39101, membersProvisional: false })
            updateGroup({ groupId, members, membersProvisional: false })
            // La lista è cambiata: rivaluta gli eventi bufferizzati in attesa della
            // member list (gate membership F1) o della chiave.
            flushPendingGroupEvents(groupId)
          } catch { /* JSON malformato */ }
        })
        return
      }

      // --- kind:39100 (metadata gruppo Tipo B: nome, foto, access) ---
      // Come il 39101: addressable cifrato con la group key. Aggiorna nome/foto
      // del gruppo lato membro (il group_key porta solo il nome iniziale, e un
      // rename dell'admin non si vedrebbe altrimenti).
      if (event.kind === 39100) {
        if (!verifyEvent(event)) {
          console.warn('[onEvent] evento non verificato, scartato:', event.kind)
          return
        }
        const groupId = event.tags.find(t => t[0] === 'g')?.[1] ?? event.tags.find(t => t[0] === 'd')?.[1]
        if (!groupId) return
        await withGroupMutation(groupId, async () => {
          if (!isCurrentEventIdentity()) return
          const knownGroup = await getGroupById(groupId)
          if (knownGroup && (knownGroup.groupType !== 'large' || knownGroup.unconfirmed || knownGroup.removed)) return
          const keys = await getAllGroupKeys(groupId)
          if (keys.length === 0) {
            bufferPendingGroupEvent(groupId, event)
            return
          }
          let json: string | null = null
          for (const k of keys) {
            try { json = decryptGroupMessage(event.content, k.keyHex); break } catch { /* prossima versione */ }
          }
          if (json == null) return
          try {
            const parsed = JSON.parse(json)
            // Applica SOLO se il publisher è admin del gruppo (anti-spoofing).
            const currentMembers = await getMembersForGroup(groupId)
            const isFromAdmin = currentMembers.some(m => m.pubkey.toLowerCase() === event.pubkey.toLowerCase() && m.role === 'admin')
            if (!isFromAdmin) return
            // Anti-rollback (fix F4): come il 39101, si adotta solo la versione
            // strettamente più nuova per questa coppia gruppo+kind, un relay può
            // ri-servire una vecchia versione firmata dei metadata.
            const syncKey = groupReplaceableKey(groupId, 39100)
            const sync = useReplaceableSyncStore.getState()
            if (!sync.isReady()) { bufferPendingGroupEvent(groupId, event); return }
            if (!sync.shouldApply(syncKey, event.created_at)) return
            const existingRec = await getGroupById(groupId)
            if (!existingRec) return
            const merged = { ...existingRec }
            let changed = false
            if (typeof parsed.name === 'string' && parsed.name.trim() && parsed.name.trim() !== merged.name) { merged.name = parsed.name.trim(); changed = true }
            // stringa = nuova foto; null = rimossa; chiave assente = invariata.
            // #8: la foto gruppo è un URL scelto dall'admin (input esterno) → accetta
            // solo https:// (blocca javascript:/data:/http tracking pixel).
            if (typeof parsed.picture === 'string' && /^https:\/\//i.test(parsed.picture) && parsed.picture !== merged.picture) { merged.picture = parsed.picture; changed = true }
            else if (parsed.picture === null && merged.picture !== undefined) { merged.picture = undefined; changed = true }
            if ((parsed.access === 'open' || parsed.access === 'closed') && parsed.access !== merged.access) { merged.access = parsed.access; changed = true }
            if (changed) {
              await upsertGroup(merged)
              updateGroup({ groupId, name: merged.name, picture: merged.picture, access: merged.access })
            }
            // Segna come applicata solo DOPO l'adozione (come il 39101): se il
            // gruppo non esisteva o la scrittura fallisce, una ri-consegna della
            // stessa versione resta ri-valutabile.
            sync.markApplied(syncKey, event.created_at)
          } catch { /* JSON malformato */ }
        })
        return
      }

      // --- kind:1059 (DM o messaggio gruppo Tipo A) ---
      const cached = await getMessageById(event.id)
      if (cached?.rumorId) return

      console.debug('[onEvent] tentativo unwrap, event.id:', event.id.slice(0, 8))
      const { kind: rumorKind, content, senderPubkey, createdAt, rumorId, replyToId, groupId, recipientPubkey, file } =
        await unwrapGiftWrapAny(event, loginMethod ?? 'generated')
      if (!isCurrentEventIdentity()) return
      console.debug('[onEvent] unwrap ok, sender:', senderPubkey.slice(0, 8), 'group:', groupId ?? 'DM')

      // Block locale: scarta tutto ciò che arriva da un mittente bloccato, DM,
      // messaggi di gruppo Tipo A e inviti, prima di persistere o notificare.
      // Le self-copy (senderPubkey === publicKey) non vengono mai filtrate.
      if (publicKey && senderPubkey !== publicKey &&
          useBlockStore.getState().isBlocked(publicKey, senderPubkey)) {
        console.debug('[onEvent] mittente bloccato, ignorato:', senderPubkey.slice(0, 8))
        return
      }

      // Trust della membership Tipo A (fix F2): un rumor con tag ["g"] (messaggio o
      // controllo kind:7/5) da un mittente fuori dalla member list locale viene
      // rifiutato, stessa logica dei kind:1060 (fix F1). Un ex-membro rimosso non
      // riceve più i wrap dagli altri membri, ma senza questo gate potrebbe ancora
      // scrivere direttamente a noi. I payload di controllo gruppo (group_key,
      // group_invite, join_request) NON hanno tag ["g"] e non passano da qui.
      // Lista locale vuota (non ancora nota) → bufferizza e rivaluta all'arrivo
      // della lista, come per i kind:1060.
      if (groupId) {
        const grpA = await getGroupById(groupId)
        const senderMembership = evaluateGroupSender(
          senderPubkey, await getMembersForGroup(groupId), publicKey, grpA?.membersProvisional || grpA?.unconfirmed
        )
        if (senderMembership === 'defer') {
          bufferPendingGroupEvent(groupId, event)
          return
        }
        if (senderMembership === 'reject') {
          console.debug('[onEvent] rumor di gruppo da mittente non membro, ignorato:', senderPubkey.slice(0, 8))
          return
        }
      }

      // --- Rumor di CONTROLLO: reazioni (kind:7) e delete (kind:5) ---
      // Vedi docs/wire-format.md. Il target è nel tag "e" (= replyToId qui).
      if (rumorKind === 7 || rumorKind === 5) {
        const targetRumorId = replyToId
        if (!targetRumorId || !publicKey) return
        if (rumorKind === 7) {
          // Reazione: applica l'emoji per autore sul messaggio target, ordinando per
          // created_at reale del rumor (i wrap arrivano fuori ordine dai relay).
          // FL-23: la reazione si lega alla conversazione in cui è arrivata. Il
          // contesto di un DM è l'ALTRA persona: chi ha reagito se non sono io, il
          // destinatario se sono io (self-copy della mia reazione). Senza questo,
          // un id trapelato da un'altra conversazione basta a far comparire una
          // reazione dove chi l'ha messa non è nemmeno membro.
          if (content) {
            useReactionStore.getState().setReaction(
              targetRumorId, senderPubkey, content, createdAt,
              contestoDiReazione(groupId, senderPubkey, publicKey, recipientPubkey),
            )
          }
          return
        }
        // kind:5, elimina per tutti (best-effort). Solo l'AUTORE del messaggio può
        // eliminarlo: verifichiamo senderPubkey del delete == autore del target.
        const target = await getMessageByRumorId(targetRumorId)
        if (target && target.senderPubkey === senderPubkey) {
          if (target.mediaUrl) revokeDecryptedMediaUrlIfUnused(target.mediaUrl, new Set([target.id]))
          await deleteMessageById(target.id)
          useChatStore.getState().removeMessage(target.id)
          // Se il target è un messaggio di gruppo Tipo A, toglilo anche dallo store
          // gruppi (chatStore.removeMessage riguarda solo i DM).
          useGroupStore.getState().removeGroupMessage(target.id)
        }
        // Tombstone (anche se il messaggio non è ancora arrivato): registra chi ha
        // chiesto la cancellazione; il messaggio verrà soppresso all'arrivo solo se
        // il suo autore coincide col richiedente.
        useDeletedMessagesStore.getState().markDeleted(publicKey, targetRumorId, senderPubkey)
        return
      }

      // --- Traccia chiamata persa offline (rumor kind:25056 in NIP-59) ---
      // Vedi docs/wire-format.md §9. Non entra in `messages`, rispetta blocchi,
      // "solo contatti" e tombstone `cleared`, e non declassa mai una chiamata risposta.
      if (rumorKind === KIND_CALL_MISSED_TRACE) {
        if (!publicKey || senderPubkey === publicKey || groupId) return
        const trace = parseMissedCallTrace(content, createdAt)
        if (!trace) return
        if (
          useSettingsStore.getState().callsAllowFrom === 'contacts' &&
          !(useContactsStore.getState().contacts[publicKey] ?? []).includes(senderPubkey)
        ) {
          return
        }
        if (isCallClearedForPeer(senderPubkey, trace.startedAt)) return
        const res = await upsertMergedCallRecord({
          callId: trace.callId,
          conversationId: senderPubkey,
          peerPubkey: senderPubkey,
          direction: 'in',
          outcome: 'missed',
          media: trace.media,
          startedAt: trace.startedAt,
          durationSec: 0,
          relayUsed: false,
        })
        if (res.changed) schedulePushCallHistory()
        const ageSec = Math.floor(Date.now() / 1000) - trace.startedAt
        if (res.inserted && notificationsEnabled && !document.hasFocus() && ageSec <= MISSED_TRACE_NOTIFY_MAX_AGE_SEC) {
          const profile = useProfileStore.getState().getProfile(senderPubkey)
          const displayName = resolveDisplayName(useNicknameStore.getState().getNickname(senderPubkey), profile, senderPubkey)
          showMissedCallNotification(displayName, senderPubkey)
        }
        return
      }

      // Tombstone: un messaggio già eliminato "per tutti" dal suo autore non va
      // ri-mostrato quando il suo gift wrap viene ri-consegnato dai relay.
      if (rumorKind !== 7 && rumorKind !== 5 && rumorId && publicKey &&
          useDeletedMessagesStore.getState().isDeletedBy(publicKey, rumorId, senderPubkey)) {
        console.debug('[onEvent] messaggio eliminato (tombstone), ignorato:', rumorId.slice(0, 8))
        return
      }

      // NIP-40: scadenza dal tag "expiration" del gift wrap esterno. Se già scaduto
      // non lo salviamo nemmeno; altrimenti lo memorizziamo per il purge client-side.
      const expTag = event.tags.find(t => t[0] === 'expiration')?.[1]
      const expiresAt = expTag && /^\d+$/.test(expTag) ? parseInt(expTag, 10) : undefined
      if (expiresAt && expiresAt <= Math.floor(Date.now() / 1000)) {
        console.debug('[onEvent] messaggio effimero già scaduto, ignorato')
        return
      }

      // Rumor kind:15 (file cifrato): l'URL del ciphertext è nel content,
      // chiave/nonce/hash/MIME nei tag del rumor → campi media del messaggio.
      const mediaFields: Partial<DecryptedMessage> = file
        ? {
            mediaUrl: content,
            mediaType: classifyMediaType(file.fileType),
            mediaKey: file.decryptionKey,
            mediaNonce: file.decryptionNonce,
            mediaHash: file.hash,
            mediaMime: file.fileType,
            mediaName: file.fileName,
            mediaSize: file.size,
          }
        : {}
      const textContent = file ? '' : content

      // Messaggio di gruppo Tipo A
      if (groupId) {
        if (!file && publicKey) {
          const ctrlA = parseGroupControl(content)
          if (ctrlA?.ctrl === 'pin') {
            const grp = await getGroupById(groupId)
            if (!grp || grp.removed || grp.unconfirmed) return
            const members = await getMembersForGroup(groupId)
            if (senderPubkey !== publicKey && !members.some(m => m.pubkey === senderPubkey)) return
            usePinnedMessagesStore.getState().applyPin(
              publicKey, groupId, ctrlA.target, ctrlA.pinned, createdAt, senderPubkey,
            )
            return
          }
        }
        // Dedup per rumorId: il mittente salva il messaggio con id=rumorId,
        // quindi getMessageById(event.id) non lo trova. Controlliamo per rumorId
        // per non riprocessare l'eco del self-wrap che arriva dal relay.
        if (rumorId) {
          const cachedByRumor = await getMessageByRumorId(rumorId, groupId)
          if (cachedByRumor) return
        }
        const isOwn = senderPubkey === publicKey
        // Anteprima del messaggio citato, come gia' nel percorso 1:1. Senza, la
        // risposta arrivava con l'ancora ma senza testo, quindi la bolla non
        // mostrava nulla sopra: la citazione esisteva solo per chi l'aveva scritta.
        let gReplyToContent: string | undefined
        let gReplyToIsOwn: boolean | undefined
        if (replyToId) {
          const storeMsgs = useGroupStore.getState().groupMessages[groupId] ?? []
          const cited = storeMsgs.find(m => m.rumorId === replyToId)
            ?? await getMessageByRumorId(replyToId, groupId)
          if (cited) {
            gReplyToContent = (cited.content.trim() || cited.mediaUrl || undefined)?.slice(0, 100)
            gReplyToIsOwn = cited.isOwn
          }
        }

        const msg: DecryptedMessage = {
          id: event.id,
          conversationId: groupId,
          groupId,
          senderPubkey,
          content: textContent,
          ...mediaFields,
          createdAt,
          isOwn,
          rumorId: rumorId || undefined,
          replyToId,
          replyToContent: gReplyToContent,
          replyToIsOwn: gReplyToIsOwn,
          expiresAt
        }
        // Eliminato in locale su questo dispositivo: il gift wrap resta sui relay e
        // senza questa guardia tornerebbe alla prima ri-consegna. Vedi
        // hiddenMessagesStore, e' una scelta locale, non un kind:5.
        if (publicKey && isNascosto(publicKey, msg.id, msg.rumorId)) return
        await saveMessage(msg)
        addGroupMessage(msg)
        upsertGroupConversation(msg)
        if (notificationsEnabled && !isOwn && !document.hasFocus()) {
          const grp = useGroupStore.getState().groups.find(g => g.groupId === groupId)
          const profile = useProfileStore.getState().getProfile(senderPubkey)
          const senderName = resolveDisplayName(useNicknameStore.getState().getNickname(senderPubkey), profile, senderPubkey)
          showMessageNotification({
            senderPubkey,
            displayName: grp?.name ?? groupId.slice(0, 8),
            messagePreview: `${senderName}: ${file ? 'Allegato' : content}`,
            conversationId: groupId
          })
        }
        return
      }

      // Payload speciali distribuiti via DM NIP-17: group_key e group_invite.
      // Questi non hanno tag ["g"] nel rumor, quindi groupId è undefined qui.
      try {
        if (file) throw new Error('skip') // kind:15 = file, mai payload di controllo
        const pinCtrl = parseGroupControl(content)
        if (pinCtrl?.ctrl === 'pin' && publicKey) {
          const peer = senderPubkey === publicKey ? (recipientPubkey ?? senderPubkey) : senderPubkey
          usePinnedMessagesStore.getState().applyPin(
            publicKey, peer, pinCtrl.target, pinCtrl.pinned, createdAt, senderPubkey,
          )
          return
        }
        const payload = JSON.parse(content)
        // Timer effimero (NIP-40): il peer ha impostato/cambiato la durata di scadenza
        // per la conversazione. Non è un messaggio da mostrare. Vedi docs/wire-format.md.
        if (payload.type === 'ephemeral_timer' && isValidEphemeralSeconds(payload.seconds) && publicKey) {
          const peer = senderPubkey === publicKey ? (recipientPubkey ?? senderPubkey) : senderPubkey
          useEphemeralTimerStore.getState().setTimer(publicKey, peer, payload.seconds, createdAt)
          return
        }
        if (
          payload.type === 'group_key' &&
          typeof payload.groupId === 'string' &&
          typeof payload.keyHex === 'string' &&
          typeof payload.keyVersion === 'number'
        ) {
          await withGroupMutation(payload.groupId, async () => {
            if (!isCurrentEventIdentity()) return
            // Se l'utente è uscito da questo gruppo, ignora il replay dell'invito/chiave
            // dai relay (i gift wrap kind:1059 non scadono subito): senza questa guardia
            // il gruppo riappare al reload. Si azzera solo con un re-join esplicito.
            if (publicKey && useLeftGroupsStore.getState().isLeft(publicKey, payload.groupId)) return

            // Autorizzazione della chiave (fix group-key injection): un group_key è
            // un DM NIP-17 inviabile da chiunque e i groupId sono pubblici sui relay
            // → la fiducia va decisa, non assunta. Vedi groupKeyTrust.ts.
            const existingGroup = await getGroupById(payload.groupId)
            const knownKeys = await getAllGroupKeys(payload.groupId)
            const localMembers = existingGroup ? await getMembersForGroup(payload.groupId) : []
            const verdict = evaluateIncomingGroupKey(
              { groupId: payload.groupId, keyHex: payload.keyHex, keyVersion: payload.keyVersion },
              senderPubkey,
              {
                groupExists: !!existingGroup,
                groupType: existingGroup?.groupType,
                groupConfirmed: !existingGroup?.unconfirmed,
                senderIsAdmin: localMembers.some(m => m.pubkey === senderPubkey && m.role === 'admin'),
                knownKeyVersions: knownKeys.map(k => k.keyVersion),
                myPubkey: publicKey
              }
            )

            if (verdict.outcome === 'reject') {
              console.debug('[onEvent] group_key rifiutato (%s), mittente:', verdict.reason, senderPubkey.slice(0, 8))
              return
            }

            if (verdict.outcome === 'pending-invite') {
              // Gruppo sconosciuto da mittente terzo: NIENTE creazione silenziosa.
              // L'invito resta in attesa di consenso esplicito (lista conversazioni).
              // Tombstone anti-replay: un invito già rifiutato non viene riproposto.
              if (publicKey && useDeclinedGroupInvitesStore.getState().isDeclined(publicKey, payload.groupId, senderPubkey)) return
              const invite: PendingGroupInvite = {
                groupId: payload.groupId,
                senderPubkey,
                keyHex: payload.keyHex,
                keyVersion: payload.keyVersion,
                groupName: typeof payload.groupName === 'string' ? payload.groupName : undefined,
                access: payload.access === 'open' ? 'open' : 'closed',
                receivedAt: Math.floor(Date.now() / 1000)
              }
              await upsertPendingGroupInvite(invite)
              addPendingGroupInvite(invite)
              return
            }

            await applyAcceptedGroupKey(
              { groupId: payload.groupId, keyVersion: payload.keyVersion, keyHex: payload.keyHex },
              senderPubkey,
              { groupName: payload.groupName, access: payload.access },
              // Self-copy dell'accettazione da un nostro dispositivo: l'admin reale
              // è nel payload (senderPubkey qui siamo noi).
              typeof payload.admin === 'string' ? payload.admin : undefined
            )
          })
          return
        }
        if (
          payload.type === 'group_invite' &&
          typeof payload.groupId === 'string' &&
          typeof payload.groupName === 'string'
        ) {
          await withGroupMutation(payload.groupId, async () => {
            if (!isCurrentEventIdentity()) return
            if (!useReplaceableSyncStore.getState().isReady()) {
              bufferPendingGroupEvent(payload.groupId, event)
              return
            }
            // Come group_key: ignora il replay dell'invito se l'utente è uscito dal gruppo.
            if (publicKey && useLeftGroupsStore.getState().isLeft(publicKey, payload.groupId)) return
            // Lista membri completa dall'invito (retrocompat: invito vecchio senza
            // `members` → fallback a [creatore, sé]). Validiamo le pubkey: è un DM
            // decifrato ma resta input esterno.
            const incoming: GroupMember[] | null = Array.isArray(payload.members)
              ? payload.members
                  .filter((m: unknown): m is { pubkey: string; role?: string } =>
                    !!m && typeof (m as { pubkey?: unknown }).pubkey === 'string' &&
                    /^[0-9a-f]{64}$/i.test((m as { pubkey: string }).pubkey))
                  .map((m: { pubkey: string; role?: string }) => ({ pubkey: m.pubkey.toLowerCase(), role: (m.role === 'admin' ? 'admin' : 'member') as GroupRole }))
              : null
            // Tri-stato: stringa = nuova foto, null = rimossa, undefined = invariata.
            // #8: accetta solo URL https:// (input esterno dall'invitante).
            const incomingPicture: string | null | undefined =
              payload.picture === null ? null
                : (typeof payload.picture === 'string' && /^https:\/\//i.test(payload.picture)) ? payload.picture
                : undefined

            const existing = await getGroupById(payload.groupId)
            const now = Math.floor(Date.now() / 1000)

            if (!existing && publicKey) {
              // La lista dichiarata dall'invitante viene accettata INTERA: il fix F3,
              // che la troncava, era stato rimosso perche' non proteggeva (bastava un
              // secondo group_invite per applicare la lista fabbricata) e perche'
              // rompeva ogni gruppo nuovo (il gate scartava i messaggi di tutti i
              // membri veri tranne l'invitante, e nessuno li recuperava). Vedi
              // groupMembershipTrust.initialMembersForInvite.
              //
              // FL-03 (audit 2026-09-21): quello che non si accetta piu' e' l'AUTORITA'
              // che quella lista si attribuisce da sola. Un `role: "admin"` scritto da
              // uno sconosciuto dentro un DM non e' una nomina: il gruppo nasce NON
              // confermato, nessun admin dichiarato puo' riscriverne il roster, e il
              // titolare vede un badge con un tap per confermare (GroupChatWindow).
              // Se l'invitante e' gia' un contatto salvato, o e' un nostro altro
              // dispositivo, il gruppo nasce confermato: la frizione sta solo dove sta
              // il rischio.
              const inviterIsKnownContact = useContactsStore.getState().isContact(publicKey, senderPubkey)
              const plan = planInviteBootstrap({
                declared: incoming,
                inviterPubkey: senderPubkey,
                myPubkey: publicKey,
                inviterIsKnownContact,
              })
              const members: GroupMember[] = plan.members
              const myRole = (members.find(m => m.pubkey === publicKey)?.role ?? 'member') as GroupRole
              const groupRecord = {
                groupId: payload.groupId,
                name: payload.groupName,
                picture: typeof incomingPicture === 'string' ? incomingPicture : undefined,
                groupType: 'small' as const,
                // Accesso reale dal payload (retrocompat: invito vecchio senza campo → 'closed').
                access: payload.access === 'open' ? 'open' as const : 'closed' as const,
                myRole,
                // Provvisoria SOLO se la lista non e' arrivata (invito vecchio): li'
                // conosciamo davvero solo {invitante, noi} e i messaggi degli altri
                // vanno messi in attesa. Se la lista c'e', e' completa e il gate puo'
                // lavorare subito, vedi initialMembersForInvite sul perche' non la
                // trattiamo piu' come non fidata.
                membersProvisional: plan.membersProvisional,
                // FL-03: da sconosciuto e non confermato = nessuna autorita' finche'
                // l'utente non conferma. `undefined` quando il gruppo nasce fidato.
                unconfirmed: plan.confirmed ? undefined : true,
                createdAt: now, lastMessageAt: now, unreadCount: 0
              }
              await upsertGroup(groupRecord)
              await upsertGroupMembers(members.map(m => ({ groupId: payload.groupId, pubkey: m.pubkey, role: m.role, addedAt: now })))
              addGroup({ ...groupRecord, members })
              // FL-12: il roster iniziale occupa la SUA posizione nella timeline del
              // gruppo (chiave condivisa col kind:39101). Senza, il primo aggiornamento
              // non avrebbe un termine di confronto e il replay dell'invito originale
              // potrebbe essere riapplicato.
              useReplaceableSyncStore.getState().markApplied(groupReplaceableKey(payload.groupId, 39101), createdAt)
              // La lista iniziale esiste ora: rivaluta gli eventi bufferizzati in
              // attesa della member list (gate membership Tipo A, fix F2).
              flushPendingGroupEvents(payload.groupId)
            } else if (existing && (existing.groupType !== 'small' || existing.removed)) {
              // Siamo stati rimossi da questo gruppo: gli inviti VECCHI restano sui
              // relay e vengono ri-consegnati al reload. Applicarli rimetterebbe la
              // lista membri com'era prima della rimozione, la sidebar tornava a
              // mostrare il conteggio vecchio, in contraddizione con l'avviso in chat.
              // Stessa logica del tombstone leftGroups per chi esce di sua volonta'.
              return
            } else if (existing && incoming && incoming.length && publicKey) {
              // Aggiornamento (addMember, rimozione o rinomina/foto). Tre gate, in
              // quest'ordine, dentro la funzione pura:
              //  1. FL-03: se il gruppo non e' confermato NESSUNO ha autorita', nemmeno
              //     chi il payload dichiara admin. E' questo che rende inutile il
              //     "secondo group_invite" con cui si aggirava il vecchio fix F3.
              //  2. anti-spoofing: il mittente dev'essere admin della lista LOCALE.
              //  3. FL-12: il roster dev'essere piu' nuovo dell'ultimo applicato, o un
              //     relay che ri-serve un vecchio invito riammette un membro rimosso
              //     (regressione di riservatezza: si ricomincia a incapsulare verso di
              //     lui), e in piu' rimetterebbe il conteggio membri a quello di prima.
              const currentMembers = await getMembersForGroup(payload.groupId)
              const syncKey = groupReplaceableKey(payload.groupId, 39101)
              const sync = useReplaceableSyncStore.getState()
              if (existing.unconfirmed) {
                await stagePendingRoster(payload.groupId, {
                  senderPubkey, createdAt, members: incoming,
                }, isCurrentEventIdentity)
                return
              }
              if (!sync.isReady()) { bufferPendingGroupEvent(payload.groupId, event); return }
              const verdict = canApplyRosterUpdate({
                senderPubkey,
                members: currentMembers.map(m => ({ pubkey: m.pubkey, role: m.role })),
                groupConfirmed: !existing.unconfirmed,
                incomingCreatedAt: createdAt,
                lastAppliedCreatedAt: sync.applied[syncKey],
                // Anche i payload legacy devono superare la baseline locale.
                payloadDeclaresVersion: typeof payload.rosterVersion === 'number',
              })
              if (verdict.apply) {
                const name = typeof payload.groupName === 'string' && payload.groupName.trim() ? payload.groupName : existing.name
                // undefined = invariata → tieni; null = rimossa → undefined; stringa = nuova.
                const picture = incomingPicture === undefined ? existing.picture
                  : incomingPicture === null ? undefined
                  : incomingPicture
                // Replace-style (fix F2): la lista dell'admin è lo STATO COMPLETO -
                // i membri locali non confermati vengono rimossi (è l'unico modo in
                // cui una rimozione si propaga ai membri restanti).
                await replaceGroupMembers(payload.groupId, incoming.map(m => ({ groupId: payload.groupId, pubkey: m.pubkey, role: m.role, addedAt: now })))
                // Lista confermata da un admin noto: da qui in poi "fuori lista"
                // significa davvero "non e' membro", e il gate puo' rifiutare.
                await upsertGroup({ ...existing, name, picture, membersProvisional: false })
                updateGroup({ groupId: payload.groupId, members: incoming, name, picture, membersProvisional: false })
                // FL-12: si marca DOPO l'adozione, cosi' un fallimento a meta' non
                // blocca per sempre gli aggiornamenti successivi.
                sync.markApplied(syncKey, createdAt)
                // La lista è cambiata: rivaluta gli eventi bufferizzati in attesa
                // della member list (gate membership Tipo A, fix F2).
                flushPendingGroupEvents(payload.groupId)
              } else if (verdict.reason !== 'not-admin') {
                // "Non admin" resta silenzioso come prima (nessun oracolo a chi prova a
                // riscrivere la lista); un replay o un gruppo da confermare no: sono due
                // stati che vale la pena vedere nei log di chi usa l'app.
                console.debug('[onEvent] aggiornamento roster non applicato (%s), gruppo:', verdict.reason, payload.groupId.slice(0, 8))
              }
            }
          })
          return
        }
        if (
          payload.type === 'group_removed' &&
          typeof payload.groupId === 'string' &&
          publicKey
        ) {
          await withGroupMutation(payload.groupId, async () => {
            if (!isCurrentEventIdentity()) return
            // Accettato SOLO da un admin di quel gruppo, stesso controllo del
            // group_invite: senza, chiunque potrebbe buttarti fuori da un gruppo
            // mandandoti un messaggio.
            const existing = await getGroupById(payload.groupId)
            if (!existing || existing.removed) return
            const currentMembers = await getMembersForGroup(payload.groupId)
            const isFromAdmin = currentMembers.some(m => m.pubkey === senderPubkey && m.role === 'admin')
            if (existing.unconfirmed) {
              await stagePendingRoster(payload.groupId, {
                senderPubkey, createdAt, removed: true,
                members: currentMembers.filter(m => m.pubkey !== publicKey).map(m => ({ pubkey: m.pubkey, role: m.role })),
              }, isCurrentEventIdentity)
              return
            }
            if (!isFromAdmin) {
              console.debug('[onEvent] group_removed da non-admin, ignorato:', senderPubkey.slice(0, 8))
              return
            }
            // Storico conservato: sono anche messaggi nostri. Cambia solo `removed`,
            // che blocca l'invio. La nostra pubkey esce dalla lista locale cosi' non
            // ci wrappiamo piu' messaggi da soli.
            await upsertGroup({ ...existing, removed: true })
            await removeGroupMember(payload.groupId, publicKey)
            // Anche `members` nello store, non solo il flag: la sidebar conta da li' e
            // senza questo continuava a mostrare il totale vecchio ("3 membri") a chi
            // era gia' stato rimosso, in contraddizione col banner nella chat.
            const afterRemoval = await getMembersForGroup(payload.groupId)
            updateGroup({
              groupId: payload.groupId,
              removed: true,
              members: afterRemoval.map(m => ({ pubkey: m.pubkey, role: m.role }))
            })
          })
          return
        }
        // Un membro comunica che sta uscendo. Lo gestisce solo l'admin, e la
        // risposta è la stessa della rimozione: fuori dalla lista e, nel Tipo B,
        // rotazione della chiave. Senza rotazione l'ex membro continuerebbe a
        // decifrare tutto il traffico successivo, è esattamente la proprietà
        // che la rotazione esiste per garantire.
        //
        // Non serve verificare che il mittente sia admin: sta parlando di SE
        // STESSO e l'unica cosa che ottiene è farsi togliere. Che non possa far
        // uscire qualcun ALTRO è garantito dal fatto che la pubkey usata è
        // quella del seal verificato, non un campo del payload.
        if (
          payload.type === 'group_leave' &&
          typeof payload.groupId === 'string' &&
          publicKey
        ) {
          const group = useGroupStore.getState().groups.find(g => g.groupId === payload.groupId)
          if (group?.myRole !== 'admin' || group.unconfirmed || group.removed) return
          if (senderPubkey === publicKey) return
          if (!group.members.some(m => m.pubkey === senderPubkey)) return // eco / duplicato
          try {
            await removeMember({
              group,
              pubkeyToRemove: senderPubkey,
              publicKey,
              loginMethod: loginMethod ?? 'generated',
              nostrClient: clientRef.current
            })
            updateGroup({
              groupId: group.groupId,
              members: group.members.filter(m => m.pubkey !== senderPubkey)
            })
          } catch (e) {
            if (isGroupSignerTimestampError(e)) setGroupSignerErrorOwner(publicKey)
            console.warn('[group_leave] rimozione/rotazione fallita:', e)
          }
          return
        }
        if (
          payload.type === 'join_request' &&
          typeof payload.groupId === 'string'
        ) {
          const group = useGroupStore.getState().groups.find(g => g.groupId === payload.groupId)
          if (group?.myRole === 'admin' && !group.unconfirmed && !group.removed) {
            const alreadyMember = group.members.some(m => m.pubkey === senderPubkey)
            if (alreadyMember) return  // richiesta duplicata / eco relay
            if (group.access === 'open' && clientRef.current) {
              // Gruppo APERTO: approvazione automatica, senza intervento dell'admin.
              // addMember consegna al richiedente la group key (Tipo B) o l'invito
              // con la lista membri (Tipo A) in un gift wrap NIP-17 cifrato, così
              // l'apertura del gruppo resta istantanea anche senza la key nel link.
              try {
                const currentGroupKey = group.groupType === 'large'
                  ? (await getCurrentGroupKey(group.groupId)) ?? undefined
                  : undefined
                await addMember({
                  group, newPubkey: senderPubkey, publicKey,
                  loginMethod: loginMethod ?? 'generated',
                  nostrClient: clientRef.current, currentGroupKey
                })
                updateGroup({
                  groupId: group.groupId,
                  members: [...group.members, { pubkey: senderPubkey, role: 'member' as const }]
                })
              } catch (e) {
                if (isGroupSignerTimestampError(e)) setGroupSignerErrorOwner(publicKey)
                // Se l'auto-approvazione fallisce (es. key non disponibile), ricadi
                // sulla coda manuale invece di perdere la richiesta.
                console.warn('[join_request] auto-approvazione gruppo aperto fallita:', e)
                addJoinRequest(payload.groupId, senderPubkey, createdAt)
              }
            } else {
              // Gruppo CHIUSO: coda di approvazione manuale (GroupInfoPanel).
              addJoinRequest(payload.groupId, senderPubkey, createdAt)
              if (notificationsEnabled && !document.hasFocus()) {
                showMessageNotification({
                  senderPubkey,
                  displayName: group.name,
                  messagePreview: t('chat.joinRequest', { name: shortPubkey(senderPubkey) }),
                  conversationId: payload.groupId
                })
              }
            }
          }
          return
        }

        // Tipo di controllo SCONOSCIUTO: si scarta comunque.
        //
        // Senza questo, un payload di controllo che questa versione non conosce
        // cadeva nel path del DM normale e il suo JSON veniva salvato e MOSTRATO
        // IN CHAT. Non è teorico: `group_leave` è appena stato aggiunto, e ogni
        // client non ancora aggiornato che lo riceve vedrebbe comparire
        // `{"type":"group_leave",...}` in una conversazione. Lo stesso varrà per
        // qualunque tipo futuro, ed è ciò che rende possibile aggiornare le due
        // piattaforme in momenti diversi senza sporcare le chat di nessuno.
        //
        // La forma `{type, groupId}` è l'involucro dei nostri payload di
        // controllo, non un messaggio scritto da una persona: scartarlo è la
        // scelta giusta anche quando non sappiamo cosa farne.
        if (typeof payload.type === 'string' && payload.type && typeof payload.groupId === 'string') {
          console.debug('[onEvent] payload di controllo sconosciuto, ignorato:', payload.type)
          return
        }
      } catch { /* non è JSON, cade nel path DM normale */ }

      // DM normale
      const isOwn = senderPubkey === publicKey
      // Self-copy: il destinatario reale arriva dal tag "p" DEL RUMOR (cifrato),
      // estratto in unwrap. Il fallback sul vecchio tag esterno "intended" serve
      // solo per gli eventi storici pre-fix già pubblicati sui relay, i nuovi
      // wrap non lo contengono più (era un leak di metadata in chiaro).
      const conversationId = isOwn
        ? (recipientPubkey ?? event.tags.find(t => t[0] === 'intended')?.[1] ?? senderPubkey)
        : senderPubkey

      let replyToContent: string | undefined
      let replyToIsOwn: boolean | undefined
      if (replyToId) {
        const storeMsgs = useChatStore.getState().messages[conversationId] ?? []
        const cited = storeMsgs.find(m => m.rumorId === replyToId)
          ?? await getMessageByRumorId(replyToId, conversationId)
        if (cited) {
          replyToContent = (cited.content.trim() || cited.mediaUrl || undefined)?.slice(0, 100)
          replyToIsOwn = cited.isOwn
        }
      }

      const msg: DecryptedMessage = {
        id: event.id,
        conversationId,
        senderPubkey,
        content: textContent,
        ...mediaFields,
        createdAt,
        isOwn,
        rumorId: rumorId || undefined,
        replyToId,
        replyToContent,
        replyToIsOwn,
        expiresAt
      }
      // Eliminato in locale su questo dispositivo: il gift wrap resta sui relay e
      // senza questa guardia tornerebbe alla prima ri-consegna. Vedi
      // hiddenMessagesStore, e' una scelta locale, non un kind:5.
      if (publicKey && isNascosto(publicKey, msg.id, msg.rumorId)) return
      await saveMessage(msg)
      addMessage(msg)
      upsertConversation(msg)

      if (msg.rumorId) {
        const pendingReplies = await getPendingRepliesForRumorId(msg.rumorId, conversationId)
        for (const reply of pendingReplies) {
          const updatedReply = {
            ...reply,
            replyToContent: (msg.content.trim() || msg.mediaUrl || undefined)?.slice(0, 100),
            replyToIsOwn: msg.isOwn,
          }
          await saveMessage(updatedReply)
          updateMessage(updatedReply)
        }
      }

      if (notificationsEnabled && !isOwn && !document.hasFocus()) {
        const profile = useProfileStore.getState().getProfile(senderPubkey)
        const displayName = resolveDisplayName(useNicknameStore.getState().getNickname(senderPubkey), profile, senderPubkey)
        showMessageNotification({
          senderPubkey,
          displayName,
          messagePreview: file ? t('chat.attachment') : content,
          conversationId,
        })
      }
    } catch (e) {
      console.debug('[onEvent] unwrap/decrypt fallito:', e)
    }
  }

  useEffect(() => {
    // Reset dello stato in-memory al cambio identità (switch multi-account o logout):
    // il DB è ora partizionato per identità, ma chatStore/groupStore sono singleton -
    // senza reset, conversazioni e gruppi dell'identità precedente resterebbero
    // visibili finché non vengono sovrascritti dal caricamento del nuovo DB.
    if (prevPubkeyRef.current !== publicKey) {
      useChatStore.setState({ conversations: [], messages: {}, activeConversation: null })
      useGroupStore.setState({ groups: [], groupMessages: {}, groupKeys: {}, joinRequests: {}, pendingGroupInvites: [], activeGroup: null })
      useReactionStore.getState().reset()
      if (prevPubkeyRef.current && prevPubkeyRef.current !== publicKey) {
        clearCallHistorySyncState(prevPubkeyRef.current)
      }
      prevPubkeyRef.current = publicKey
    }

    if (!publicKey) return

    // BUG-25 FIX (S25): non aprire la subscription finché la chiave privata
    // non è disponibile per i login che la richiedono.
    if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) {
      console.debug('[ChatLayout] in attesa della chiave privata, subscription sospesa')
      return
    }

    const client = new NostrClient(relays)
    clientRef.current = client
    registerBlossomServerFetcher((pk) => client.fetchBlossomServers(pk))

    if (hasKey) {
      client.setWorkerAuth()
    } else if (isRemoteLogin(loginMethod ?? 'generated')) {
      client.enableRemoteAuth(getSigner(loginMethod ?? 'generated'))
    }

    const monitor = new RelayMonitor(setStatus, () => client.getConnectionStatus())
    monitor.watch(relays)
    monitorRef.current = monitor

    // Chiamate (NIP-AC). Sta dentro QUESTO effetto e non in uno suo perché il
    // client vive qui: un effetto separato con le stesse dipendenze correrebbe
    // contro la sua creazione e la sua distruzione.
    // ChatLayout non sa cosa contengano i 21059, decifra e decide callStore.
    configureCallHistorySync({ selfPubkey: publicKey, loginMethod: loginMethod ?? 'generated' })
    useCallStore.getState().configure({
      selfPubkey: publicKey,
      loginMethod: loginMethod ?? 'generated',
      publishSignal: (wrap, peer) => client.publishCallSignal(wrap, peer),
      publishToOwnDevices: (wrap) => client.publishToOwnDevices(wrap),
      // Scoperta dei DM-relay del peer, non bloccante: riempie la cache che
      // publishCallSignal legge, e con essa l'inbox del destinatario. Fallire
      // non ha conseguenze, si resta sui relay generici, come prima.
      warmPeerRelays: (peer) => {
        void client.fetchDmRelays(peer).catch(() => {})
      },
      publishMissedCallTrace: async (peer, callId, media, startedAt) => {
        const wrap = await createRecipientOnlyGiftWrapAny({
          kind: KIND_CALL_MISSED_TRACE,
          content: buildMissedCallTraceContent({ callId, media, startedAt }),
          extraTags: [['call-id', callId], ['call-type', media]],
          senderPubkey: publicKey,
          recipientPubkeyHex: peer,
          loginMethod: loginMethod ?? 'generated',
          rumorCreatedAt: startedAt,
        })
        await client.publishToRecipientDmRelays(wrap, peer)
      },
      onCallRecorded: () => schedulePushCallHistory(),
    })
    // Sblocca l'audio al primo gesto dell'utente, qualunque esso sia. Le policy
    // autoplay tengono l'AudioContext sospeso finché non c'è stata
    // un'interazione: una chiamata che arriva DOPO non ha un gesto a cui
    // appoggiarsi, e senza questo squillerebbe muta.
    const sbloccaAudio = () => primeRingtone()
    window.addEventListener('pointerdown', sbloccaAudio, { once: true })
    window.addEventListener('keydown', sbloccaAudio, { once: true })

    // Scheda chiusa o navigazione via: React non smonta niente, quindi senza
    // questo la chiamata in corso non veniva chiusa affatto e il peer restava
    // dieci secondi a parlare da solo prima che il timeout ICE lo avvisasse.
    //
    // `pagehide` e non `beforeunload`: quest'ultimo non e' affidabile su mobile,
    // dove la pagina viene scaricata senza passarci. Il teardown non attende
    // nulla, il saluto e' gia' cifrato e pronto, perche' dopo questo handler
    // non c'e' piu' un turno di event loop garantito.
    const salutaEChiudi = (e: PageTransitionEvent) => {
      // `persisted` true = la pagina entra nella bfcache e PUO' tornare. Su
      // mobile succede a ogni cambio di app: chiudere li' ucciderebbe una
      // chiamata viva per un gesto che non la termina affatto, e lascerebbe la
      // UI azzerata al ritorno. Se la pagina viene poi scartata davvero, il peer
      // ricade sul timeout ICE, cioe' il comportamento che c'era prima di
      // questo codice, quindi nessuna regressione.
      if (e.persisted) return
      useCallStore.getState().teardown()
    }
    window.addEventListener('pagehide', salutaEChiudi)
    client
      .subscribeToCallSignaling(publicKey, (event) => {
        void useCallStore.getState().handleWrap(event)
      })
      .then((sub) => {
        if (cancelled) { sub.close(); return }
        callSubRef.current = sub
      })
      .catch((err) => {
        // Le chiamate degradano da sole: senza subscription non si squilla, ma
        // messaggi e gruppi continuano a funzionare.
        console.warn('[ChatLayout] subscription chiamate non aperta:', err)
      })
    client
      .subscribeToCallHistory(publicKey, (event) => {
        void handleRemoteCallHistoryEvent(event)
      })
      .then((sub) => {
        if (cancelled) { sub.close(); return }
        callHistorySubRef.current = sub
      })
      .catch((err) => {
        console.debug('[ChatLayout] subscription storico chiamate non aperta:', err)
      })
    void pullCallHistoryOnce(publicKey, loginMethod ?? 'generated')

    console.debug('[ChatLayout] apertura subscription per', publicKey.slice(0, 8))

    // Profilo PROPRIO (kind:0): ConversationList scarica solo i profili dei
    // contatti, il proprio non lo caricava nessuno → resolveDisplayName ricadeva
    // sulla npub abbreviata e l'header mostrava la chiave invece del nome.
    // isStale evita il refetch quando è già in cache.
    if (useProfileStore.getState().isStale(publicKey)) {
      fetchAndStoreProfile(client, publicKey).catch((e) =>
        console.debug('[ChatLayout] fetch profilo proprio fallito:', e)
      )
    }

    // Sync opt-in della block list: adotta la mute list remota cifrata (NIP-51)
    // come sorgente di verità. No-op se il sync è disabilitato. Fire-and-forget.
    pullMuteList(publicKey, loginMethod ?? 'generated').catch((e) =>
      console.debug('[ChatLayout] pull mute list fallito:', e)
    )
    pullContactList(publicKey, loginMethod ?? 'generated').catch((e) =>
      console.debug('[ChatLayout] pull rubrica fallito:', e)
    )
    pullNicknames(publicKey, loginMethod ?? 'generated').catch((e) =>
      console.debug('[ChatLayout] pull soprannomi fallito:', e)
    )

    // S31: subscribeToMessages è async (attende ensureRelay + _onauth su tutti i
    // relay prima della REQ). Flag cancelled: se il cleanup gira prima che la
    // Promise si risolva, la subscription appena creata viene chiusa subito.
    //
    // Carica il DB prima di aprire la subscription per calcolare il `since` corretto:
    // - DB popolato → solo delta dall'ultimo messaggio noto (buffer 5 min per sicurezza)
    // - DB vuoto (primo avvio o storage cancellata) → 6 mesi di storia
    // Questo evita di perdere messaggi storici se l'IndexedDB è integra e permette
    // di recuperare il massimo possibile se invece è stata svuotata.
    let cancelled = false
    // #12: per i signer remoti (NIP-07/46) attende lo sblocco della DB key at-rest
    // PRIMA di leggere/scrivere i messaggi, così non li si legge in chiaro né si
    // mostra "enc:" spazzatura. No-op per chiave locale o at-rest disattivato; con
    // timeout interno non blocca mai (al peggio degrada in chiaro).
    ensureRemoteDbKeyReady(publicKey, loginMethod ?? 'generated').finally(() => {
      if (cancelled) return
    // .catch(() => []): su iOS Safari, orderBy().uniqueKeys() lancia
    // "unable to open cursor" → promise non gestita che blocca la subscription.
    // Con il fallback a [], la lista conversazioni parte vuota ma la sub apre.
    getConversationSummaries()
      .catch((): ConversationSummary[] => [])
      .then(summaries => {
        if(cancelled || useAuthStore.getState().publicKey!==publicKey)return
        // Filtra i messaggi di gruppo (conversationId = UUID, non pubkey valida)
        // altrimenti nip19.npubEncode() lancia un'eccezione nel rendering.
        // unreadCount: badge dei non letti col principio "ultimo inviato" (calcolato
        // dalla history, così sopravvive ai reload, coerente col separatore in chat).
        for (const s of summaries) {
          if (s.lastMessage.groupId || !s.lastMessage.isOwn) continue
          const peer = s.lastMessage.conversationId.toLowerCase()
          const prev = lastOwnMessageAtRef.current[peer] ?? 0
          if (s.lastMessage.createdAt > prev) lastOwnMessageAtRef.current[peer] = s.lastMessage.createdAt
        }
        const convs = summaries
          .filter(s => !s.lastMessage.groupId)
          .map(s => ({
            contactPubkey: s.lastMessage.conversationId,
            lastMessage: s.lastMessage,
            unreadCount: s.unreadCount,
            unreadMessageCount: s.unreadCount,
            unreadCallCount: 0,
            hasOwnMessage: s.hasOwnMessage,
          }))
        setConversations(convs)
        setLastOwnMsgVersion((v) => v + 1)
        useChatStore.getState().syncCalls(allCallsRef.current, {
          readAtByPeer: useConversationPrefsStore.getState().chatCallsReadAt?.[publicKey] ?? {},
          lastOwnMessageAtByPeer: lastOwnMessageAtRef.current,
        })
        void getLastOwnMessageTimestamps()
          .then((ownMap) => {
            if (cancelled || useAuthStore.getState().publicKey !== publicKey) return
            let changed = false
            for (const [peer, ts] of Object.entries(ownMap)) {
              if (ts > (lastOwnMessageAtRef.current[peer] ?? 0)) {
                lastOwnMessageAtRef.current[peer] = ts
                changed = true
              }
            }
            if (changed) {
              setLastOwnMsgVersion((v) => v + 1)
              useChatStore.getState().syncCalls(allCallsRef.current, {
                readAtByPeer: useConversationPrefsStore.getState().chatCallsReadAt?.[publicKey] ?? {},
                lastOwnMessageAtByPeer: lastOwnMessageAtRef.current,
              })
            }
          })
          .catch(() => {})

        if (cancelled) return

        console.debug('[ChatLayout] apertura subscription senza since, recupero storia completa')

        client.subscribeToMessages(publicKey, onEventStable, 0).then((sub) => {
          if (cancelled) { sub.close(); return }
          subRef.current = sub
        }).catch((err) => {
          console.warn('[ChatLayout] apertura subscription fallita:', err)
        })
      })

    // Carica gruppi da DB e apre subscription kind:1060.
    // I try-catch per-iterazione garantiscono che la sub apra anche su iOS Safari
    // dove getMembersForGroup/getCurrentGroupKey possono lanciare "unable to open cursor"
    // per via dei compound primary key su groupMembers/groupKeys.
    getAllGroups().then(async groups => {
      if (cancelled || groups.length === 0) return
      for (const g of groups) {
        try {
          const members = await getMembersForGroup(g.groupId)
          addGroup({ ...g, members })
        } catch {
          addGroup({ ...g, members: [] })
        }
        try {
          const key = await getCurrentGroupKey(g.groupId)
          if (key) setGroupKey(key)
        } catch {
          // key non disponibile, verrà recuperata al prossimo messaggio kind:1060
        }
      }
      // La subscription kind:1060 NON si apre più qui: la gestisce l'effect
      // reattivo su groupIdsKey (sotto), che la (ri)apre ogni volta che l'insieme
      // dei gruppi nello store cambia. Così un gruppo Tipo B entrato durante la
      // sessione (ricevuto via group_key, creato o join via link) riceve i
      // messaggi subito, senza dover attendere un reload.
    }).catch(err => console.warn('[ChatLayout] group load failed:', err))

    // Inviti di gruppo in attesa di consenso: persistiti in Dexie, la decisione
    // dell'utente non va né riproposta come nuova né persa al reload. Dentro il
    // gate ensureRemoteDbKeyReady perché keyHex è cifrata at-rest.
    getPendingGroupInvites()
      .then(invites => { if (!cancelled) setPendingGroupInvites(invites) })
      .catch(err => console.warn('[ChatLayout] caricamento inviti pendenti fallito:', err))
    }) // fine gate ensureRemoteDbKeyReady

    if (hasKey) {
      client.publishDmRelayList().catch(err =>
        console.warn('kind:10050 update failed:', err)
      )
    } else if (isRemoteLogin(loginMethod ?? 'generated')) {
      client.publishDmRelayListRemote().catch(err =>
        console.warn('kind:10050 (signer remoto) update failed:', err)
      )
    }

    return () => {
      console.debug('[ChatLayout] cleanup subscription per', publicKey.slice(0, 8))
      cancelled = true
      subRef.current?.close()
      groupSubRef.current?.close()
      callSubRef.current?.close()
      callHistorySubRef.current?.close()
      configureCallHistorySync(null)
      registerBlossomServerFetcher(null)
      window.removeEventListener('pointerdown', sbloccaAudio)
      window.removeEventListener('keydown', sbloccaAudio)
      window.removeEventListener('pagehide', salutaEChiudi)
      // Chiude anche una chiamata in corso: il client sta per essere distrutto,
      // lasciarla aperta significherebbe una sessione WebRTC viva senza più
      // alcun canale di signaling per chiuderla.
      useCallStore.getState().teardown()
      client.close()
      monitor.stopAll()
      clearAll()
      clientRef.current = null
      subRef.current = null
      groupSubRef.current = null
      callSubRef.current = null
      callHistorySubRef.current = null
      monitorRef.current = null
    }
  }, [relays, publicKey, hasKey, loginMethod]) // eslint-disable-line

  // Subscription kind:1060 REATTIVA all'insieme dei gruppi (BUG: messaggi Tipo B
  // non arrivano senza reload). L'effect di mount apriva la sub una volta sola coi
  // gruppi già in DB, ma quando un gruppo Tipo B entra DURANTE la sessione
  // (group_key ricevuto, gruppo creato, o join via link) nessuno riapriva la sub:
  // i kind:1060 di quel gruppo non venivano mai richiesti ai relay finché non si
  // ricaricava la pagina. Ora la chiave di dipendenza è l'elenco ordinato dei
  // groupId nello store: a ogni variazione (ri)apriamo la sub con l'insieme
  // completo. Chiudiamo la sub precedente DOPO l'apertura della nuova per non
  // lasciare finestre senza copertura.
  const groupIdsKey = useGroupStore(s => [...new Set(s.groups.map(g => g.groupId))].sort().join(','))
  useEffect(() => {
    const client = clientRef.current
    if (!client || !publicKey || !groupIdsKey) return
    if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) return
    let cancelled = false
    client.subscribeToGroupMessages(groupIdsKey.split(','), onEventStable, 0)
      .then(sub => {
        if (cancelled || !sub) { sub?.close(); return }
        groupSubRef.current?.close()
        groupSubRef.current = sub
      })
      .catch(err => console.warn('[ChatLayout] subscription gruppi (reattiva) fallita:', err))
    return () => { cancelled = true }
  }, [groupIdsKey, publicKey, hasKey, loginMethod, onEventStable])

  // BUG-RECONNECT FIX: riconnessione periodica mentre la tab è visibile.
  // nostr-tools SimplePool NON ri-invia le REQ quando un WebSocket si riconnette:
  // se la connessione cade (glitch di rete, browser power-saving), la subscription
  // diventa "fantasma", nessun errore, zero messaggi, finché non si fa logout+login.
  // Ogni 5 minuti (con tab visibile) chiudiamo la sub corrente e la riapriamo con
  // since = now - 48h (finestra NIP-59) per recuperare i messaggi persi.
  // existsById scarta i vecchi già in DB, _isDuplicateLive scarta i duplicati in-memory.
  useEffect(() => {
    const RECONNECT_MS = 5 * 60 * 1000
    const id = setInterval(() => {
      if (!clientRef.current || !publicKey) return
      if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) return
      if (document.visibilityState !== 'visible') return // gestito da visibilitychange

      console.debug('[ChatLayout] reconnect periodico, riapertura subscription')
      subRef.current?.close()
      subRef.current = null
      groupSubRef.current?.close()
      groupSubRef.current = null
      callSubRef.current?.close()
      callSubRef.current = null
      callHistorySubRef.current?.close()
      callHistorySubRef.current = null
      const since = Math.floor(Date.now() / 1000) - 48 * 3600
      const reconnectClient = clientRef.current
      reconnectClient
        .subscribeToMessages(publicKey, onEventStable, since)
        .then(sub => { if (clientRef.current === reconnectClient) subRef.current = sub; else sub.close() })
        .catch(err => console.warn('[ChatLayout] reconnect periodico fallito:', err))
      reconnectClient
        .subscribeToCallSignaling(publicKey, (event) => {
          void useCallStore.getState().handleWrap(event)
        })
        .then(callSub => { if (clientRef.current === reconnectClient) callSubRef.current = callSub; else callSub.close() })
        .catch(err => console.warn('[ChatLayout] reconnect chiamate fallito:', err))
      reconnectClient
        .subscribeToCallHistory(publicKey, (event) => {
          void handleRemoteCallHistoryEvent(event)
        })
        .then(histSub => { if (clientRef.current === reconnectClient) callHistorySubRef.current = histSub; else histSub.close() })
        .catch(err => console.debug('[ChatLayout] reconnect storico chiamate fallito:', err))
      const reconnectGroupIds = useGroupStore.getState().groups.map(g => g.groupId)
      if (reconnectGroupIds.length > 0) {
        reconnectClient.subscribeToGroupMessages(reconnectGroupIds, onEventStable, since)
          .then(groupSub => {
            if (!groupSub) return
            if (clientRef.current === reconnectClient) groupSubRef.current = groupSub; else groupSub.close()
          })
          .catch(err => console.warn('[ChatLayout] reconnect gruppo fallito:', err))
      }
    }, RECONNECT_MS)
    return () => clearInterval(id)
  }, [publicKey, hasKey, loginMethod, onEventStable]) // eslint-disable-line

  // Recupero rapido: un relay dell'utente rimasto giu' (429, 503, rete) non deve
  // aspettare il giro dei 5 minuti. Controllo ogni 5s a scheda visibile; la
  // riapertura segue un'attesa crescente (vedi relayRecovery.ts). Stessa
  // riapertura del giro periodico: since = now - 48h, i duplicati li scartano
  // existsById e _isDuplicateLive.
  useEffect(() => {
    const recovery = new RelayRecovery()
    const id = setInterval(() => {
      const client = clientRef.current
      if (!client || !publicKey) return
      if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) return
      if (document.visibilityState !== 'visible') return
      const giu = relayGiu(client.getUserRelays(), client.getConnectionStatus())
      if (!recovery.check(giu.length, Date.now())) return

      console.debug('[ChatLayout] relay giu', giu, ': riapro le subscription')
      subRef.current?.close()
      subRef.current = null
      groupSubRef.current?.close()
      groupSubRef.current = null
      callSubRef.current?.close()
      callSubRef.current = null
      callHistorySubRef.current?.close()
      callHistorySubRef.current = null
      const since = Math.floor(Date.now() / 1000) - 48 * 3600
      client.subscribeToMessages(publicKey, onEventStable, since)
        .then(sub => { if (clientRef.current === client) subRef.current = sub; else sub.close() })
        .catch(err => console.warn('[ChatLayout] recupero relay fallito:', err))
      client.subscribeToCallSignaling(publicKey, (event) => {
        void useCallStore.getState().handleWrap(event)
      })
        .then(callSub => { if (clientRef.current === client) callSubRef.current = callSub; else callSub.close() })
        .catch(err => console.warn('[ChatLayout] recupero relay chiamate fallito:', err))
      client.subscribeToCallHistory(publicKey, (event) => {
        void handleRemoteCallHistoryEvent(event)
      })
        .then(histSub => { if (clientRef.current === client) callHistorySubRef.current = histSub; else histSub.close() })
        .catch(err => console.debug('[ChatLayout] recupero relay storico chiamate fallito:', err))
      const groupIds = useGroupStore.getState().groups.map(g => g.groupId)
      if (groupIds.length > 0) {
        client.subscribeToGroupMessages(groupIds, onEventStable, since)
          .then(groupSub => {
            if (!groupSub) return
            if (clientRef.current === client) groupSubRef.current = groupSub; else groupSub.close()
          })
          .catch(err => console.warn('[ChatLayout] recupero relay gruppi fallito:', err))
      }
    }, 5_000)
    return () => clearInterval(id)
  }, [publicKey, hasKey, loginMethod, onEventStable]) // eslint-disable-line

  // Reinvio automatico dei messaggi diretti 'non inviati', in TUTTE le
  // conversazioni (prima solo in quella aperta, e solo all'evento 'online').
  // Parte poco dopo l'avvio, al ritorno della rete, al ritorno sulla scheda e
  // ogni minuto a scheda visibile. Un messaggio che fallisce di nuovo resta
  // 'failed' con il suo "Riprova": nessun ciclo stretto, il prossimo giro e' fra
  // un minuto. Vedi lib/chat/ritrasmissione.ts.
  //
  // SOLO con la chiave in locale. Con un signer esterno (NIP-07, NIP-46) ogni
  // ritrasmissione rifa' i gift wrap e chiede firme al signer: un messaggio che
  // continua a fallire farebbe comparire una richiesta di firma al minuto. Li'
  // resta il "Riprova" manuale, che e' l'utente a chiedere.
  useEffect(() => {
    if (!publicKey) return
    let annullato = false
    let inCorso = false
    const giro = async () => {
      const client = clientRef.current
      if (annullato || inCorso || !client) return
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      inCorso = true
      try {
        // Gruppi: si ripubblicano eventi GIÀ firmati, quindi nessuna richiesta
        // di firma, e vale anche con un signer esterno (vedi ritrasmissioneGruppi).
        for (const id of messaggiGruppoInCoda()) {
          if (annullato || useAuthStore.getState().publicKey !== publicKey) return
          // Prima di ripubblicare si guarda se il messaggio va ancora spedito:
          // cancellato dall'utente, scaduto (effimero) o in un gruppo da cui si è
          // usciti o si è stati rimossi, non deve più partire.
          const msg = await getMessageById(id)
          const gruppo = msg?.groupId ? useGroupStore.getState().groups.find(g => g.groupId === msg.groupId) : undefined
          const scaduto = msg?.expiresAt !== undefined && msg.expiresAt <= Math.floor(Date.now() / 1000)
          if (!msg || scaduto || !gruppo || gruppo.removed) {
            rimuoviDallaCodaGruppi(id)
            continue
          }
          const esito = await ripubblicaGruppo(id, (e) => e.kind === 1059
            ? client.publish(e)
            : client.publishGroupEvent(e as any)) // eslint-disable-line @typescript-eslint/no-explicit-any
          if (esito !== true) continue
          // Riletto: durante la pubblicazione l'utente può averlo cancellato, e
          // salvarlo di nuovo lo farebbe ricomparire.
          const attuale = await getMessageById(id)
          if (!attuale) continue
          const inviato = { ...attuale }
          delete inviato.sendState
          await saveMessage(inviato)
          useGroupStore.getState().updateGroupMessage(inviato)
        }
        if (isRemoteLogin(loginMethod ?? 'generated') || !hasKey) return
        const conversazioni = useChatStore.getState().conversations.map(c => c.contactPubkey)
        for (const id of conversazioni) {
          let after: string | undefined
          for (;;) {
            const pagina = await getFailedMessagePage(id, after)
            for (const msg of pagina) {
              if (annullato || useAuthStore.getState().publicKey !== publicKey) return
              if (!daRitrasmettere(msg, Math.floor(Date.now() / 1000))) continue
              try {
                const inviato = await ritrasmetti(msg, {
                  publicKey,
                  loginMethod: loginMethod ?? 'generated',
                  publishDmPair: (r, se, p) => client.publishDmPair(r, se, p),
                })
                if (!inviato) continue
                await deleteMessageById(msg.id)
                useChatStore.getState().removeMessage(msg.id)
                await saveMessage(inviato)
                useChatStore.getState().addMessage(inviato)
                useChatStore.getState().upsertConversation(inviato)
              } catch (e) {
                console.debug('[ChatLayout] reinvio automatico non riuscito, resta "non inviato":', e)
              }
            }
            if (pagina.length < 100) break
            after = pagina[pagina.length - 1].id
          }
        }
      } finally {
        inCorso = false
      }
    }
    const avvio = setTimeout(() => { void giro() }, 10_000)
    const periodico = setInterval(() => { void giro() }, 60_000)
    const suOnline = () => { void giro() }
    const suVisibile = () => { if (document.visibilityState === 'visible') void giro() }
    window.addEventListener('online', suOnline)
    document.addEventListener('visibilitychange', suVisibile)
    return () => {
      annullato = true
      clearTimeout(avvio)
      clearInterval(periodico)
      window.removeEventListener('online', suOnline)
      document.removeEventListener('visibilitychange', suVisibile)
    }
  }, [publicKey, hasKey, loginMethod])

  // S35: Foreground recovery, riapre la subscription quando la pagina
  // torna visibile dopo essere stata in background.
  // I browser possono sospendere/chiudere i WebSocket inattivi in background.
  // SimplePool non gestisce la riconnessione autonoma: la subscription
  // diventa "fantasma" (nessun errore, zero messaggi live).
  // Strategia: al visibilitychange visible, chiudi sub corrente e riaprila.
  useEffect(() => {
    let cancelledReopen = false

    const reopenSubscriptions = (reason: string) => {
      const client = clientRef.current
      if (!client || !publicKey) return
      if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) return

      console.debug(`[ChatLayout] ${reason}, riapertura subscription`)
      subRef.current?.close()
      subRef.current = null
      groupSubRef.current?.close()
      groupSubRef.current = null
      callSubRef.current?.close()
      callSubRef.current = null
      callHistorySubRef.current?.close()
      callHistorySubRef.current = null
      cancelledReopen = false

      // Per la recovery usiamo since = now - 48h: NIP-59 randomizza il created_at
      // del Gift Wrap fino a 48h nel passato, quindi con only 30min si perdevano
      // messaggi il cui timestamp casuale era più vecchio di 30 minuti.
      const sinceRecovery = Math.floor(Date.now() / 1000) - 48 * 3600
      client.subscribeToMessages(publicKey, onEventStable, sinceRecovery).then((sub) => {
        if (cancelledReopen || clientRef.current !== client) { sub.close(); return }
        subRef.current = sub
        console.debug('[ChatLayout] subscription riaperta dopo foreground')
      }).catch((err) => {
        console.warn('[ChatLayout] foreground recovery fallita:', err)
      })
      client.subscribeToCallSignaling(publicKey, (event) => {
        void useCallStore.getState().handleWrap(event)
      }).then((callSub) => {
        if (cancelledReopen || clientRef.current !== client) { callSub.close(); return }
        callSubRef.current = callSub
      }).catch((err) => {
        console.warn('[ChatLayout] foreground recovery chiamate fallita:', err)
      })
      client.subscribeToCallHistory(publicKey, (event) => {
        void handleRemoteCallHistoryEvent(event)
      }).then((histSub) => {
        if (cancelledReopen || clientRef.current !== client) { histSub.close(); return }
        callHistorySubRef.current = histSub
      }).catch((err) => {
        console.debug('[ChatLayout] foreground recovery storico chiamate fallita:', err)
      })
      const recoveryGroupIds = useGroupStore.getState().groups.map(g => g.groupId)
      if (recoveryGroupIds.length > 0) {
        client.subscribeToGroupMessages(recoveryGroupIds, onEventStable, sinceRecovery)
          .then(recoveryGroupSub => {
            if (cancelledReopen || clientRef.current !== client) { recoveryGroupSub?.close(); return }
            if (recoveryGroupSub) groupSubRef.current = recoveryGroupSub
          })
          .catch(err => console.warn('[ChatLayout] foreground recovery gruppo fallita:', err))
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      reopenSubscriptions('foreground recovery')
    }
    const handleOnline = () => {
      if (document.visibilityState !== 'visible') return
      reopenSubscriptions('online recovery')
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)
    return () => {
      cancelledReopen = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
    }
  }, [publicKey, hasKey, loginMethod, onEventStable]) // eslint-disable-line

  // Gestisce inviti da /group/join: apre un gruppo dopo navigazione o dopo login.
  // Il clientRef.current è già settato dall'effect di subscription (definito prima).
  useEffect(() => {
    if (!publicKey || (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey)) return

    const pendingOpen = sessionStorage.getItem('pendingOpenGroup')
    if (pendingOpen) {
      sessionStorage.removeItem('pendingOpenGroup')
      setActiveGroup(pendingOpen)
      markGroupRead(pendingOpen)
      setShowSidebar(false)
    }

    const pendingJoinRaw = sessionStorage.getItem('pendingGroupJoin')
    if (!pendingJoinRaw) return
    sessionStorage.removeItem('pendingGroupJoin')

    ;(async () => {
      try {
        // `keyHex` NON viene più letto: era la seconda copia dell'adesione con
        // la chiave nel link (l'altra era in GroupJoinPage), quella che scatta
        // dopo il login. Installava una chiave di gruppo scelta da chi ha
        // scritto l'URL senza passare da evaluateIncomingGroupKey e senza
        // consenso. Un `pendingGroupJoin` salvato da una versione precedente
        // può ancora contenere il campo: viene semplicemente ignorato.
        const { groupId, adminPubkey, groupName } = JSON.parse(pendingJoinRaw) as {
          groupId: string; adminPubkey: string | null; groupName: string
        }
        if (adminPubkey && /^[0-9a-f]{64}$/.test(adminPubkey) && clientRef.current) {
          const payload = JSON.stringify({ type: 'join_request', groupId, groupName })
          const { toRecipient } = await createGiftWrapsAny(
            payload, publicKey, adminPubkey, loginMethod ?? 'generated'
          )
          await clientRef.current.publish(toRecipient)
        }
      } catch (e) {
        console.warn('[ChatLayout] pendingGroupJoin fallito:', e)
      }
    })()
  }, [publicKey, hasKey, loginMethod]) // eslint-disable-line

  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (needsPrivateKey || !publicKey || e.repeat) return
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setShowQuickSwitcher((v) => !v)
      } else if (e.key === ',') {
        e.preventDefault()
        setShowAccountMenu(false)
        setShowQuickSwitcher(false)
        setShowSettings((v) => !v)
      } else if (key === 'l') {
        const bridge = getDesktopBridge()
        if (!bridge) return
        e.preventDefault()
        void bridge.keychain
          .getStatus()
          .then((s) => {
            if (s.pinEnabled && !s.locked) void bridge.keychain.lockNow()
          })
          .catch(() => {})
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [needsPrivateKey, publicKey])

  const persistSidebarWidth = (width: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width))
    } catch {
      // Storage unavailable
    }
  }

  const resetSidebarWidth = () => {
    setSidebarWidth(SIDEBAR_DEFAULT)
    persistSidebarWidth(SIDEBAR_DEFAULT)
  }

  const handleSidebarResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    sidebarDragCleanupRef.current?.()
    const startX = e.clientX
    const startW = sidebarWidthRef.current
    const prevUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'
    setIsResizingSidebar(true)

    const onMove = (ev: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(startW + (ev.clientX - startX)))
    }
    const finish = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      document.body.style.userSelect = prevUserSelect
      setIsResizingSidebar(false)
      persistSidebarWidth(sidebarWidthRef.current)
      sidebarDragCleanupRef.current = null
    }
    sidebarDragCleanupRef.current = finish
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  const isMac =
    getDesktopBridge()?.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || ''))

  const handleStartChat = (pubkey: string) => {
    if (publicKey) {
      useConversationPrefsStore.getState().clearManualUnread(publicKey, pubkey)
      useConversationPrefsStore.getState().markChatCallsRead(publicKey, pubkey)
    }
    setShowNewChat(false)
    setInitialUnreadCount(0)
    setActiveGroup(null)
    setActiveConversation(pubkey)
    markConversationRead(pubkey)
    setShowSidebar(false)
  }

  const handleSelectConversation = (pubkey: string, messageId?: string) => {
    if (publicKey) {
      useConversationPrefsStore.getState().clearManualUnread(publicKey, pubkey)
      useConversationPrefsStore.getState().markChatCallsRead(publicKey, pubkey)
    }
    const conv = conversations.find(c => c.contactPubkey === pubkey)
    setInitialUnreadCount(messageId ? 0 : (conv?.unreadCount ?? 0))
    setScrollToMessageId(messageId ?? null)
    setActiveGroup(null)
    setActiveConversation(pubkey)
    markConversationRead(pubkey)
    setShowSidebar(false)
  }

  const handleSelectGroup = (groupId: string, messageId?: string) => {
    if (publicKey) useConversationPrefsStore.getState().clearManualUnread(publicKey, groupId)
    setScrollToMessageId(messageId ?? null)
    clearActiveConversation()
    setActiveGroup(groupId)
    markGroupRead(groupId)
    setShowSidebar(false)
  }

  const handleBackToList = () => {
    setShowSidebar(true)
    clearActiveConversation()
    setActiveGroup(null)
  }

  const handleSelectResult = (pubkey: string, messageId?: string) => {
    if (publicKey) {
      useConversationPrefsStore.getState().clearManualUnread(publicKey, pubkey)
      useConversationPrefsStore.getState().markChatCallsRead(publicKey, pubkey)
    }
    setInitialUnreadCount(0)
    setScrollToMessageId(messageId ?? null)
    setActiveGroup(null)
    setActiveConversation(pubkey)
    markConversationRead(pubkey)
    setShowSearch(false)
    setShowSidebar(false)
  }

  const handleSelectGroupResult = (groupId: string,messageId?:string) => {
    if (publicKey) useConversationPrefsStore.getState().clearManualUnread(publicKey, groupId)
    setScrollToMessageId(messageId ?? null)
    clearActiveConversation()
    setActiveGroup(groupId)
    markGroupRead(groupId)
    setShowSearch(false)
    setShowSidebar(false)
  }

  return (
    <main
      className="flex h-full overflow-hidden bg-gray-50 dark:bg-amoled-bg dark:text-gray-100"
      // Safe-area iOS (PWA standalone, status bar translucida): senza questo la
      // sidebar e le header finiscono SOTTO orologio/batteria e i bottoni in cima
      // non si riescono a toccare. Il bottom è gestito dai singoli componenti
      // (MessageInput, FAB) per non raddoppiare l'inset.
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >

      {needsPrivateKey && <RestoreKeyBanner />}
      {groupSignerErrorOwner && groupSignerErrorOwner === publicKey && (
        <div
          role="alert"
          className="motion-toast-in fixed left-1/2 -translate-x-1/2 z-50 flex items-start gap-3 w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white/95 dark:bg-amoled-surface/95 backdrop-blur-md border border-red-400 p-4 shadow-modal-light dark:shadow-modal-dark text-sm text-red-600 dark:text-red-400"
          style={{ top: 'calc(var(--desktop-titlebar-h, 0px) + 1rem + env(safe-area-inset-top, 0px))' }}
        >
          <p className="flex-1">{t('chat.group.error.signerTimestamp')}</p>
          <button onClick={() => setGroupSignerErrorOwner(null)} aria-label={t('chat.action.close')}>
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}
      {callError && !callOverlayVisible && (
        <div
          role="alert"
          className="motion-toast-in fixed left-1/2 -translate-x-1/2 z-50 flex items-start gap-3 w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white/95 dark:bg-amoled-surface/95 backdrop-blur-md border border-red-400 p-4 shadow-modal-light dark:shadow-modal-dark text-sm text-red-600 dark:text-red-400"
          style={{ top: 'calc(var(--desktop-titlebar-h, 0px) + 1rem + env(safe-area-inset-top, 0px))' }}
        >
          <p className="flex-1">{callError}</p>
          <button onClick={dismissCallError} aria-label={t('chat.action.close')}>
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SIDEBAR */}
      {/* Titolo della pagina per screen reader (VoiceOver/TalkBack navigano per titoli). */}
      <h1 className="sr-only">{t('chat.landmark.title')}</h1>
      <nav
        aria-label={t('chat.landmark.list')}
        style={{ '--sidebar-w': `${sidebarWidth}px` } as CSSProperties}
        className={`
          relative flex flex-col
          bg-white dark:bg-amoled-surface
          border-r border-gray-200 dark:border-amoled-border
          w-full md:w-[var(--sidebar-w)] shrink-0
          ${showSidebar ? 'flex' : 'hidden md:flex'}
        `}
      >
        <div ref={accountRef} className="relative px-3 py-2.5 border-b border-gray-100 dark:border-amoled-border bg-white dark:bg-amoled-surface">
          {/* Riga 1: account (avatar + nome → menu) | azioni frequenti (Cerca, Nuova chat) */}
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => setShowAccountMenu((v) => !v)}
              aria-label={t('chat.accountMenu')}
              aria-expanded={showAccountMenu}
              className="flex items-center gap-2 min-w-0 rounded-xl pl-1 pr-2 py-1 touch:min-h-11 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
            >
              <Avatar pubkey={publicKey || ''} name={ownName} picture={ownProfile?.picture} size="sm" />
              <span className="font-semibold text-gray-900 dark:text-gray-100 text-sm truncate max-w-[9rem]">{ownName}</span>
              <Icon name="chevronDown" className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${showAccountMenu ? 'rotate-180' : ''}`} />
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setShowSearch(true)}
                title={t('chat.search.inMessages')}
                aria-label={t('chat.search.inMessages')}
                className="w-10 h-10 touch:w-11 touch:h-11 rounded-xl text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-100 dark:hover:bg-amoled-elevated press-scale transition-colors"
              >
                <Icon name="search" className="w-5 h-5" />
              </button>
              <button
                onClick={() => setShowNewChat(true)}
                title={t('chat.newConversation')}
                aria-label={t('chat.newConversation.long')}
                className="w-10 h-10 touch:w-11 touch:h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg flex items-center justify-center hover:brightness-110 press-scale transition shadow-violet-sm"
              >
                <Icon name="plus" className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Riga 2: stato relay */}
          <div className="mt-2">
            <RelayStatusBar />
          </div>

          {/* Riga 3: switch Chat | Chiamate */}
          {!showSearch && (
            <div
              role="tablist"
              aria-label={t('chat.landmark.list')}
              className="mt-2 relative flex gap-1 p-1 rounded-xl bg-obsidian-tint dark:bg-amoled-elevated text-xs font-medium"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-0.375rem)] rounded-lg bg-white dark:bg-amoled-surface shadow-sm border border-obsidian-line/60 dark:border-white/5 transition-transform duration-200 ease-out-expo"
                style={{ transform: sidebarTab === 'calls' ? 'translateX(calc(100% + 0.25rem))' : 'translateX(0)' }}
              />
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'chats'}
                onClick={() => setSidebarTab('chats')}
                className={`relative z-[1] flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg touch:min-h-10 transition-colors ${
                  sidebarTab === 'chats'
                    ? 'text-primary dark:text-purple-300 font-semibold'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                <Icon name="chat" className="w-3.5 h-3.5 shrink-0" />
                <span>{t('chat.nav.chats')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'calls'}
                onClick={() => setSidebarTab('calls')}
                className={`relative z-[1] flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg touch:min-h-10 transition-colors ${
                  sidebarTab === 'calls'
                    ? 'text-primary dark:text-purple-300 font-semibold'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                <Icon name="phone" className="w-3.5 h-3.5 shrink-0" />
                <span>{t('chat.nav.calls')}</span>
                {unreadCallsTabCount > 0 && (
                  <span className="motion-pop-in min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center leading-none tabular-nums">
                    {unreadCallsTabCount > 99 ? '99+' : unreadCallsTabCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Menu account: raccoglie le azioni meno frequenti */}
          {accountMenuPresence.mounted && (
            <div className={`absolute left-3 top-full mt-1 z-40 w-60 origin-top-left bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-2xl shadow-modal-light dark:shadow-modal-dark py-1.5 ${
              accountMenuPresence.state === 'closing' ? 'motion-popover-out pointer-events-none' : 'motion-popover-in'
            }`}>
              <button onClick={() => { setShowAccountMenu(false); setShowIdentity(true) }} className="w-full flex items-center gap-3 px-3.5 py-2.5 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors">
                <Icon name="id" className="w-[18px] h-[18px] text-gray-400" />{' '}
                {t('auth.identity.title')}
              </button>
              <button onClick={() => { setShowAccountMenu(false); navigate('/drive') }} className="w-full flex items-center gap-3 px-3.5 py-2.5 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors">
                <Icon name="clip" className="w-[18px] h-[18px] text-gray-400" />{' '}
                {t('chat.menu.drive')}
              </button>
              <button onClick={() => { setShowAccountMenu(false); setShowContacts(true) }} className="w-full flex items-center gap-3 px-3.5 py-2.5 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors">
                <Icon name="contacts" className="w-[18px] h-[18px] text-gray-400" />{' '}
                {t('chat.menu.contacts')}
              </button>
              <button onClick={() => { setShowAccountMenu(false); setShowSettings(true) }} className="w-full flex items-center gap-3 px-3.5 py-2.5 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors">
                <Icon name="gear" className="w-[18px] h-[18px] text-gray-400 shrink-0" />
                <span>{t('settings.title')}</span>
                <kbd className="hidden md:inline ml-auto text-[11px] font-mono text-gray-500 dark:text-gray-400 px-1.5 py-0.5 rounded-md border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-surface">
                  {isMac ? '⌘,' : 'Ctrl+,'}
                </kbd>
              </button>
              <div className="h-px bg-gray-100 dark:bg-amoled-border mx-2 my-1" />
              <button onClick={() => toggleTheme()} className="w-full flex items-center gap-3 px-3.5 py-2.5 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors">
                <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] text-gray-400" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" /></svg>
                {t(theme === 'dark' ? 'chat.menu.themeLight' : 'chat.menu.themeDark')}
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          {/* Sessione 26: banner installazione PWA */}
          <InstallBanner />
          {/* Sessione 27: banner permesso notifiche (solo se status === 'default') */}
          <NotificationBanner />
          <InboxQuotaNotice />
          <AtRestQueueNotice onOpenSettings={() => setShowSettings(true)} />
          <div key={showSearch ? 'search' : sidebarTab} className="flex-1 min-h-0 flex flex-col motion-tab-fade">
          {showSearch ? (
            <SearchPanel
              onSelectResult={handleSelectResult}
              onSelectGroup={handleSelectGroupResult}
              onClose={() => setShowSearch(false)}
            />
          ) : sidebarTab === 'calls' ? (
            <Suspense fallback={null}>
              <CallsList
                calls={allCalls}
                nostrClient={clientRef.current}
                onSelectChat={handleSelectConversation}
                onOpenSettings={() => setShowSettings(true)}
                onNewCall={() => setShowNewCall(true)}
              />
            </Suspense>
          ) : (
            <ConversationList onSelect={handleSelectConversation} onSelectGroup={handleSelectGroup} nostrClient={clientRef.current} onNewChat={() => setShowNewChat(true)} onAcceptGroupInvite={handleAcceptGroupInvite} onDeclineGroupInvite={handleDeclineGroupInvite} />
          )}
          </div>
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.sidebar.resize')}
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          onPointerDown={handleSidebarResizeStart}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault()
              const next = clampSidebarWidth(sidebarWidth - 16)
              setSidebarWidth(next)
              persistSidebarWidth(next)
            } else if (e.key === 'ArrowRight') {
              e.preventDefault()
              const next = clampSidebarWidth(sidebarWidth + 16)
              setSidebarWidth(next)
              persistSidebarWidth(next)
            } else if (e.key === 'Home') {
              e.preventDefault()
              resetSidebarWidth()
            }
          }}
          className="hidden md:block absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize z-20 group/resize focus:outline-none"
        >
          <span
            aria-hidden="true"
            className={`block w-[2px] ml-auto h-full transition-colors duration-150 ${
              isResizingSidebar
                ? 'bg-primary dark:bg-purple-400'
                : 'bg-transparent group-hover/resize:bg-primary/45 dark:group-hover/resize:bg-purple-400/50 group-focus-visible/resize:bg-primary dark:group-focus-visible/resize:bg-purple-400'
            }`}
          />
        </div>
      </nav>

      {/* AREA CHAT */}
      <section
        aria-label={t('chat.landmark.chat')}
        className={`
          flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden
          ${showSidebar ? 'hidden md:flex' : 'flex'}
        `}
      >
        <div className="md:hidden shrink-0">
          <MobileOfflineBanner />
          <InboxQuotaNotice />
          <AtRestQueueNotice onOpenSettings={() => setShowSettings(true)} />
        </div>
        {activeGroup ? (
          <GroupChatWindow
            // Una istanza per gruppo: risposta in corso, inoltro, errori,
            // pannelli aperti e testo nel composer non devono passare da un
            // gruppo all'altro (rischio concreto di scrivere nel gruppo sbagliato).
            key={activeGroup}
            groupId={activeGroup}
            scrollToMessageId={scrollToMessageId}
            nostrClient={clientRef.current}
            onBack={handleBackToList}
            loginMethod={loginMethod ?? 'generated'}
          />
        ) : activeConversation ? (
          <ChatWindow
            contactPubkey={activeConversation}
            nostrClient={clientRef.current}
            onBack={handleBackToList}
            initialUnreadCount={initialUnreadCount}
            scrollToMessageId={scrollToMessageId}
            onScrollHandled={() => setScrollToMessageId(null)}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center bg-gray-50 dark:bg-amoled-bg text-gray-500 dark:text-gray-400">
            <div className="flex flex-col items-center text-center space-y-3 px-6">
              <img
                src="/app/empty-chat-3d.webp"
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="w-28 h-28 object-contain landing-float"
              />
              <p className="font-medium text-gray-600 dark:text-gray-400">
                {t('chat.noOpenConversation')}
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('chat.selectConversation')}
              </p>
              <button
                onClick={() => setShowNewChat(true)}
                className="mt-2 inline-flex items-center gap-1.5 px-5 py-2 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg rounded-xl text-sm hover:brightness-110 press-scale shadow-violet-sm transition font-medium"
              >
                <Icon name="plus" className="w-4 h-4" />
                {t('chat.newChat')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Nuova chat: ora sempre nell'header della sidebar (avatar-menu + Cerca +
          Nuova chat), quindi niente FAB duplicato. */}

      {showNewChat && (
        <NewChatModal
          initialInput={newChatInitialInput || undefined}
          onClose={() => {
            setShowNewChat(false)
            setNewChatInitialInput('')
          }}
          onStart={(pk) => {
            setNewChatInitialInput('')
            handleStartChat(pk)
          }}
          onGroupCreated={(groupId) => {
            setNewChatInitialInput('')
            setShowNewChat(false)
            handleSelectGroup(groupId)
          }}
          nostrClient={clientRef.current}
        />
      )}
      {pendingShare && !needsPrivateKey && (
        <ShareTargetModal
          payload={pendingShare}
          onClose={() => useIncomingShareStore.getState().dismissPick()}
          onPickChat={(pubkey) => {
            useIncomingShareStore.getState().dispatchToChat(pubkey, pendingShare)
            handleSelectConversation(pubkey)
          }}
          onPickGroup={(groupId) => {
            useIncomingShareStore.getState().dispatchToGroup(groupId, pendingShare)
            handleSelectGroup(groupId)
          }}
          onPickDrive={
            pendingShare.kind === 'files' && driveAvailable()
              ? () => {
                  useIncomingShareStore.getState().dispatchToDrive(pendingShare.files)
                  navigate('/drive')
                }
              : null
          }
        />
      )}
      {showIdentity && (
        <IdentityPanel
          onClose={() => setShowIdentity(false)}
          onOpenNip05={() => {
            setShowIdentity(false)
            setShowNip05(true)
          }}
        />
      )}
      {showNip05 && <Nip05Page variant="modal" onClose={() => setShowNip05(false)} />}
      {showContacts && (
        <ContactsPanel
          onClose={() => setShowContacts(false)}
          onStartChat={(pubkey) => { setShowContacts(false); handleSelectConversation(pubkey) }}
          nostrClient={clientRef.current}
        />
      )}
      {showNewCall && (
        <Suspense fallback={null}>
          <NewCallModal
            onClose={() => setShowNewCall(false)}
            nostrClient={clientRef.current}
          />
        </Suspense>
      )}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsPanel onClose={() => setShowSettings(false)} />
        </Suspense>
      )}
      {showQuickSwitcher && !needsPrivateKey && (
        <QuickSwitcherModal
          onClose={() => setShowQuickSwitcher(false)}
          onSelectChat={(pubkey) => {
            setShowQuickSwitcher(false)
            handleSelectConversation(pubkey)
          }}
          onSelectGroup={(groupId) => {
            setShowQuickSwitcher(false)
            handleSelectGroup(groupId)
          }}
        />
      )}
      {/* Chiamate: montate a livello di layout, non dentro ChatWindow. Una
          chiamata deve poter squillare mentre si è in un'altra conversazione,
          nelle impostazioni, o senza alcuna chat aperta. Entrambi i componenti
          si auto-nascondono quando non c'è nulla da mostrare. */}
      <IncomingCallModal />
      <RelayBlockedModal />
      <CallOverlay />
    </main>
  )
}
