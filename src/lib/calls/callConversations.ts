import type { Conversation } from '../../types/nostr'
import type { CallRecord } from './callHistory'
import { isIncomingMissedCall } from './callLabels'

const HEX64_RE = /^[0-9a-f]{64}$/i

export interface PeerCallSummary {
  latestCall: CallRecord
  hasOwnCall: boolean
  lastHandledCallAt: number
  unreadMissedCount: number
}

export interface SummarizeCallsOptions {
  readAtByPeer: Readonly<Record<string, number>>
  lastOwnMessageAtByPeer?: Readonly<Record<string, number>>
  activePeer?: string | null
}

/** Timestamp effettivo dell'ultima attività (messaggio o chiamata) di una conversazione. */
export function conversationActivityAt(
  conv: Pick<Conversation, 'lastMessage' | 'lastCall'>,
): number {
  return Math.max(conv.lastMessage?.createdAt ?? 0, conv.lastCall?.startedAt ?? 0)
}

/** True se l'anteprima della lista Chat deve mostrare l'ultima chiamata invece dell'ultimo messaggio. */
export function shouldShowCallPreview(
  conv: Pick<Conversation, 'lastMessage' | 'lastCall'>,
): boolean {
  return Boolean(
    conv.lastCall &&
      (!conv.lastMessage || conv.lastCall.startedAt >= conv.lastMessage.createdAt),
  )
}

/** Chiamata iniziata o gestita localmente (azzera le chiamate perse precedenti). */
export function isOwnOrHandledCall(
  call: Pick<CallRecord, 'direction' | 'outcome'>,
): boolean {
  return call.direction === 'out' || call.outcome === 'answered' || call.outcome === 'declined'
}

/** Attività di chiamata sufficiente a considerare la chat accettata (fuori dalle Richieste). */
export function isAcceptedCallActivity(
  call: Pick<CallRecord, 'direction' | 'outcome'>,
): boolean {
  return call.direction === 'out' || call.outcome === 'answered'
}

/** Aggrega lo storico chiamate per peer (chiave pubkey lowercase hex-64). */
export function summarizeCallsByPeer(
  calls: readonly CallRecord[],
  opts: SummarizeCallsOptions,
): Map<string, PeerCallSummary> {
  const grouped = new Map<string, CallRecord[]>()
  for (const call of calls) {
    const peer = call.peerPubkey.toLowerCase()
    if (!HEX64_RE.test(peer)) continue
    const list = grouped.get(peer)
    if (list) list.push(call)
    else grouped.set(peer, [call])
  }

  const active = opts.activePeer ? opts.activePeer.toLowerCase() : null
  const summaries = new Map<string, PeerCallSummary>()
  for (const [peer, list] of grouped) {
    let latestCall = list[0]
    let hasOwnCall = false
    let lastHandledCallAt = 0

    for (const c of list) {
      if (
        c.startedAt > latestCall.startedAt ||
        (c.startedAt === latestCall.startedAt && c.callId.localeCompare(latestCall.callId) < 0)
      ) {
        latestCall = c
      }
      if (isAcceptedCallActivity(c)) hasOwnCall = true
      if (isOwnOrHandledCall(c) && c.startedAt > lastHandledCallAt) {
        lastHandledCallAt = c.startedAt
      }
    }

    const boundary = Math.max(
      opts.readAtByPeer[peer] ?? 0,
      opts.lastOwnMessageAtByPeer?.[peer] ?? 0,
      lastHandledCallAt,
    )
    const unreadMissedCount =
      active === peer
        ? 0
        : list.reduce(
            (n, c) => (isIncomingMissedCall(c) && c.startedAt > boundary ? n + 1 : n),
            0,
          )

    summaries.set(peer, {
      latestCall,
      hasOwnCall,
      lastHandledCallAt,
      unreadMissedCount,
    })
  }
  return summaries
}

/** Fonde conversazioni DM e storico chiamate mantenendo separati i contatori non letti. */
export function mergeConversationsWithCalls(
  conversations: readonly Conversation[],
  calls: readonly CallRecord[],
  opts: SummarizeCallsOptions,
): Conversation[] {
  const summaries = summarizeCallsByPeer(calls, opts)
  const seenPeers = new Set<string>()
  const merged: Conversation[] = []

  for (const c of conversations) {
    const peer = c.contactPubkey.toLowerCase()
    seenPeers.add(peer)
    const msgUnread = c.unreadMessageCount ?? Math.max(0, c.unreadCount - (c.unreadCallCount ?? 0))
    const summary = summaries.get(peer)
    if (summary) {
      merged.push({
        ...c,
        lastCall: summary.latestCall,
        hasOwnCall: summary.hasOwnCall,
        unreadMessageCount: msgUnread,
        unreadCallCount: summary.unreadMissedCount,
        unreadCount: msgUnread + summary.unreadMissedCount,
      })
    } else if (c.lastMessage) {
      merged.push({
        ...c,
        lastCall: undefined,
        hasOwnCall: false,
        unreadMessageCount: msgUnread,
        unreadCallCount: 0,
        unreadCount: msgUnread,
      })
    }
  }

  for (const [peer, summary] of summaries) {
    if (seenPeers.has(peer)) continue
    merged.push({
      contactPubkey: peer,
      lastCall: summary.latestCall,
      unreadCount: summary.unreadMissedCount,
      unreadMessageCount: 0,
      unreadCallCount: summary.unreadMissedCount,
      hasOwnMessage: false,
      hasOwnCall: summary.hasOwnCall,
    })
  }

  merged.sort((a, b) => {
    const diff = conversationActivityAt(b) - conversationActivityAt(a)
    return diff !== 0 ? diff : a.contactPubkey.localeCompare(b.contactPubkey)
  })
  return merged
}

/** Numero di chiamate perse non ancora viste nella tab/sezione Chiamate. */
export function countUnreadCallsTab(
  calls: readonly CallRecord[],
  opts: {
    callsTabSeenAt: number
    readAtByPeer: Readonly<Record<string, number>>
    lastOwnMessageAtByPeer?: Readonly<Record<string, number>>
    blocked?: ReadonlySet<string> | readonly string[]
  },
): number {
  const blockedSet = new Set<string>()
  if (opts.blocked) {
    for (const p of opts.blocked) blockedSet.add(p.toLowerCase())
  }

  const lastHandledByPeer = new Map<string, number>()
  for (const c of calls) {
    const peer = c.peerPubkey.toLowerCase()
    if (!HEX64_RE.test(peer) || blockedSet.has(peer)) continue
    if (isOwnOrHandledCall(c)) {
      const prev = lastHandledByPeer.get(peer) ?? 0
      if (c.startedAt > prev) lastHandledByPeer.set(peer, c.startedAt)
    }
  }

  let count = 0
  for (const c of calls) {
    if (!isIncomingMissedCall(c)) continue
    const peer = c.peerPubkey.toLowerCase()
    if (!HEX64_RE.test(peer) || blockedSet.has(peer)) continue
    const boundary = Math.max(
      opts.callsTabSeenAt,
      opts.readAtByPeer[peer] ?? 0,
      opts.lastOwnMessageAtByPeer?.[peer] ?? 0,
      lastHandledByPeer.get(peer) ?? 0,
    )
    if (c.startedAt > boundary) count++
  }
  return count
}
