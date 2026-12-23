import { getGroupById, getMembersForGroup, replaceGroupMembers, upsertGroup } from '../db/database'
import { useGroupStore } from '../../store/groupStore'
import { groupReplaceableKey, shouldApplyReplaceable, useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { canApplyRosterUpdate } from './groupMembershipTrust'
import type { Group } from '../../types/nostr'

// Gli handler ricevono eventi asincroni da più relay. Un solo aggiornamento per
// gruppo può leggere e sostituire il roster alla volta, compresa la conferma UI.
const groupMutations = new Map<string, Promise<unknown>>()
export async function withGroupMutation<T>(groupId: string, op: () => Promise<T>): Promise<T> {
  const previous = groupMutations.get(groupId) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(op)
  groupMutations.set(groupId, next)
  try {
    return await next
  } finally {
    if (groupMutations.get(groupId) === next) groupMutations.delete(groupId)
  }
}

type PendingRoster = NonNullable<Group['pendingRoster']>

// Un candidato non modifica membri, ruoli o baseline. Si conserva soltanto
// l'ultimo da un admin del roster iniziale, per poterlo rivalutare al consenso.
export async function stagePendingRoster(
  groupId: string, candidate: PendingRoster, isCurrent: () => boolean = () => true,
): Promise<boolean> {
  if (!isCurrent()) return false
  const group = await getGroupById(groupId)
  if (!group?.unconfirmed || group.groupType !== 'small' || group.removed) return false
  const members = await getMembersForGroup(groupId)
  if (!isCurrent()) return false
  const baseline = useReplaceableSyncStore.getState().applied[groupReplaceableKey(groupId, 39101)]
  const verdict = canApplyRosterUpdate({
    senderPubkey: candidate.senderPubkey,
    members,
    groupConfirmed: true,
    incomingCreatedAt: candidate.createdAt,
    lastAppliedCreatedAt: baseline,
    payloadDeclaresVersion: false,
  })
  if (!verdict.apply || !shouldApplyReplaceable(group.pendingRoster?.createdAt, candidate.createdAt)) return false
  const pendingRoster: PendingRoster = {
    senderPubkey: candidate.senderPubkey,
    createdAt: candidate.createdAt,
    members: candidate.members.map(m => ({ pubkey: m.pubkey, role: m.role })),
    ...(candidate.removed ? { removed: true } : {}),
  }
  await upsertGroup({ ...group, pendingRoster })
  if (!isCurrent()) return false
  useGroupStore.getState().updateGroup({ groupId, pendingRoster })
  return true
}

export async function confirmUnconfirmedGroup(
  groupId: string, myPubkey: string, isCurrent: () => boolean = () => true,
): Promise<boolean> {
  return withGroupMutation(groupId, async () => {
    if (!isCurrent()) return false
    const group = await getGroupById(groupId)
    if (!isCurrent() || !group) return false
    if (!group.unconfirmed) return true
    const sync = useReplaceableSyncStore.getState()
    if (!sync.isReady()) return false
    const syncKey = groupReplaceableKey(groupId, 39101)
    const currentMembers = await getMembersForGroup(groupId)
    if (!isCurrent()) return false
    const pending = group.pendingRoster
    let adopted: PendingRoster | undefined
    if (pending && sync.shouldApply(syncKey, pending.createdAt) && canApplyRosterUpdate({
      senderPubkey: pending.senderPubkey,
      members: currentMembers,
      groupConfirmed: true,
      incomingCreatedAt: pending.createdAt,
      lastAppliedCreatedAt: sync.applied[syncKey],
      payloadDeclaresVersion: false,
    }).apply) {
      const now = Math.floor(Date.now() / 1000)
      await replaceGroupMembers(groupId, pending.members.map(m => ({ ...m, groupId, addedAt: now })))
      if (!isCurrent()) return false
      adopted = pending
    }
    const members = adopted?.members ?? currentMembers.map(m => ({ pubkey: m.pubkey, role: m.role }))
    const updated = {
      ...group,
      unconfirmed: false,
      pendingRoster: undefined,
      ...(adopted ? {
        membersProvisional: false,
        myRole: members.find(m => m.pubkey === myPubkey)?.role ?? group.myRole,
        removed: adopted.removed === true || !members.some(m => m.pubkey === myPubkey),
      } : {}),
    }
    await upsertGroup(updated)
    if (!isCurrent()) return false
    useGroupStore.getState().updateGroup({ ...updated, members })
    if (adopted) sync.markApplied(syncKey, adopted.createdAt)
    return true
  })
}
