import type { Event, EventTemplate } from 'nostr-tools'
import { randomUUID } from '../uuid'
import { t } from '../../i18n'
import { useAuthStore } from '../../store/authStore'
import { nextGroupTimestamp } from './groupTimestamp'
import { isGroupSignerTimestampError } from './groupSigning'
import { withGroupMutation } from './groupConsent'
import { groupReplaceableKey, useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { createGiftWrapsAny } from './nip17'
import { generateGroupKey, encryptGroupMessage, signEventTemplate } from './nip17Group'
import {
  upsertGroup, upsertGroupMembers, upsertGroupKey, deleteGroup,
  removeGroupMember, getMembersForGroup, getCurrentGroupKey,
  getAllGroupKeys, getGroupById
} from '../db/database'
import type { NostrClient } from './client'
import type { Group, GroupType, GroupAccess, GroupKey, GroupMember } from '../../types/nostr'
import type { LoginMethod } from './nip17Group'
import { getBackendOrigin } from '../desktop/bridge'

function assertCurrentOwner(owner: string): void {
  if (useAuthStore.getState().publicKey !== owner) throw new Error('AT_REST_IDENTITY_CHANGED')
}

function markLocalVersion(groupId: string, kind: number, createdAt: number | undefined, owner: string): void {
  assertCurrentOwner(owner)
  if (createdAt !== undefined) useReplaceableSyncStore.getState().markApplied(groupReplaceableKey(groupId, kind), createdAt)
}

async function publishForOwner(client: NostrClient, event: Event, owner: string): Promise<void> {
  assertCurrentOwner(owner)
  await client.publish(event)
}

function requireConfirmedGroup(group: Group): void {
  if (group.unconfirmed) throw new Error(t('chat.group.unconfirmed.body'))
}

// Signing can wait for an external app. Refuse a prepared control event when
// membership, authority, metadata or keys changed during that wait. Counters
// and message activity are intentionally excluded and preserved by callers.
async function guardPreparedGroup(group: Group, owner: string): Promise<() => Promise<void>> {
  const groupId = group.groupId
  const snapshot = async () => {
    const record = await getGroupById(groupId)
    const members = await getMembersForGroup(groupId)
    const keys = await getAllGroupKeys(groupId)
    assertCurrentOwner(owner)
    if (!record || record.groupType !== 'large' || record.unconfirmed || record.removed || record.myRole !== 'admin' ||
        record.name !== group.name || (record.picture ?? undefined) !== (group.picture ?? undefined) || record.access !== group.access) {
      throw new Error(t('chat.error.sendFailed'))
    }
    return JSON.stringify([
      record.name, record.picture, record.groupType, record.access, record.myRole, record.keyVersion,
      members.map(member => [member.pubkey, member.role]).sort(),
      keys.map(key => [key.keyVersion, key.keyHex]).sort(),
      useReplaceableSyncStore.getState().applied[groupReplaceableKey(groupId, 39100)],
      useReplaceableSyncStore.getState().applied[groupReplaceableKey(groupId, 39101)],
    ])
  }
  const expected = await snapshot()
  return async () => {
    if (await snapshot() !== expected) throw new Error(t('chat.error.sendFailed'))
  }
}

/**
 * FL-12 (audit 2026-09-21): marcatore di versione del roster dentro il payload
 * `group_invite`.
 *
 * Un client che lo manda dichiara di saper gestire l'anti-replay: chi lo riceve
 * applica il confronto di recency OBBLIGATORIO sulla timeline del gruppo (vedi
 * canApplyRosterUpdate). Il VALORE non decide l'ordine — l'ordine lo decide il
 * `created_at` del rumor, che è firmato dall'autore — serve solo a distinguere un
 * client aggiornato da uno vecchio. Entrambi devono comunque superare la
 * baseline locale del roster: l'assenza del marcatore non autorizza replay.
 *
 * Conseguenza voluta: un vecchio `group_invite` replicato da un relay non
 * riammette più un membro rimosso, perché non è più nuovo dell'ultimo applicato.
 */
export async function createGroup(params: {
  name: string
  picture?: string
  memberPubkeys: string[]
  groupType: GroupType
  access: GroupAccess
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
}): Promise<{ group: Group; groupKey: GroupKey | null }> {
  const { name, picture, memberPubkeys, groupType, access, publicKey, loginMethod, nostrClient } = params
  assertCurrentOwner(publicKey)
  const groupId = randomUUID()
  const now = Math.floor(Date.now() / 1000)
  const allMemberPubkeys = [...memberPubkeys, publicKey]
  const rosterCreatedAt = groupType === 'small' && nostrClient
    ? nextGroupTimestamp(groupId, 39101, publicKey) : undefined

  const members: GroupMember[] = allMemberPubkeys.map(pk => ({
    pubkey: pk,
    role: (pk === publicKey ? 'admin' : 'member') as 'admin' | 'member'
  }))

  const group: Group = {
    groupId,
    name: name.trim(),
    picture,
    groupType,
    access,
    myRole: 'admin',
    members,
    createdAt: now,
    lastMessageAt: now,
    unreadCount: 0
  }

  // A signer timestamp mismatch is a rejected operation, not a recoverable
  // relay error. Validate both control events before local state or key fanout.
  const groupKey: GroupKey | null = groupType === 'large'
    ? { groupId, keyVersion: 1, keyHex: generateGroupKey() } : null
  const preparedMetadata = groupKey && nostrClient
    ? await _prepareMetadata(group, groupKey, loginMethod, publicKey) : null
  const preparedRoster = groupKey && nostrClient
    ? await _prepareMemberList(group, groupKey, members, loginMethod, publicKey) : null
  assertCurrentOwner(publicKey)

  // GroupRecord = Omit<Group, 'members'>, la tabella groupMembers è separata
  const { members: _m, ...groupRecord } = group
  await upsertGroup(groupRecord)
  assertCurrentOwner(publicKey)
  await upsertGroupMembers(
    allMemberPubkeys.map(pk => ({
      groupId,
      pubkey: pk,
      role: (pk === publicKey ? 'admin' : 'member') as 'admin' | 'member',
      addedAt: now
    }))
  )

  markLocalVersion(groupId, 39101, rosterCreatedAt, publicKey)

  if (groupKey) {
    const keyHex = groupKey.keyHex
    await upsertGroupKey(groupKey)
    if (preparedMetadata) markLocalVersion(groupId, preparedMetadata.kind, preparedMetadata.created_at, publicKey)
    if (preparedRoster) markLocalVersion(groupId, preparedRoster.kind, preparedRoster.created_at, publicKey)

    if (nostrClient) {
      const keyPayload = JSON.stringify({
        type: 'group_key', groupId, keyHex, keyVersion: 1, groupName: name.trim(), access
      })
      try {
        for (const recipient of memberPubkeys) {
          const { toRecipient, toSelf } = await createGiftWrapsAny(keyPayload, publicKey, recipient, loginMethod)
          await publishForOwner(nostrClient, toRecipient, publicKey)
          await publishForOwner(nostrClient, toSelf, publicKey)
        }
      } catch (e) {
        // Le chiavi sono l'unica cosa senza cui il gruppo non esiste per nessun
        // altro. Se non partono, il record locale va rimosso: `upsertGroup` e'
        // gia' avvenuto sopra, e lasciarlo li' produce un gruppo che compare in
        // sidebar, non si apre e non e' ricreabile - nessuno ripubblica le chiavi
        // dopo. Meglio un errore onesto e un secondo tentativo pulito.
        assertCurrentOwner(publicKey)
        await deleteGroup(groupId)
        throw e
      }
      // Metadata (39100) e lista membri (39101) sono RECUPERABILI: vengono
      // ripubblicati a ogni cambio di composizione o di nome. Un relay che li
      // rifiuta - sono kind addressable poco comuni - non deve far fallire la
      // creazione dopo che le chiavi sono gia' partite: il gruppo funzionerebbe
      // comunque, ma l'utente si ritrovava con un errore e un gruppo monco.
      await _publishPrepared(preparedMetadata, nostrClient, groupId, publicKey)
      await _publishPrepared(preparedRoster, nostrClient, groupId, publicKey)
    }
  } else {
    if (nostrClient) {
      // La lista membri COMPLETA va nell'invito: nei gruppi Tipo A ogni messaggio
      // è un gift wrap per-membro, quindi un membro che non conosce tutti gli altri
      // non riesce a scrivergli. Senza `members` il ricevente conosceva solo
      // [creatore, sé] e i suoi messaggi non arrivavano agli altri.
      const invitePayload = JSON.stringify({
        type: 'group_invite', groupId, groupName: name.trim(), picture, access,
        rosterVersion: rosterCreatedAt,
        members: members.map(m => ({ pubkey: m.pubkey, role: m.role }))
      })
      try {
        for (const recipient of memberPubkeys) {
          const { toRecipient } = await createGiftWrapsAny(invitePayload, publicKey, recipient, loginMethod, undefined, undefined, undefined, rosterCreatedAt)
          await publishForOwner(nostrClient, toRecipient, publicKey)
        }
      } catch (e) {
        // Come per il Tipo B: senza inviti il gruppo non esiste per nessun altro e
        // non c'e' modo di rimandarli. Si rimuove il record locale.
        assertCurrentOwner(publicKey)
        await deleteGroup(groupId)
        throw e
      }
      // Self-invite: altri dispositivi del creatore (es. Android) scoprono il gruppo
      // processando questo gift wrap dalla propria inbox kind:1059. Best-effort: se
      // fallisce il gruppo funziona lo stesso su questo dispositivo.
      const { toRecipient: selfWrap } = await createGiftWrapsAny(invitePayload, publicKey, publicKey, loginMethod, undefined, undefined, undefined, rosterCreatedAt)
      await publishForOwner(nostrClient, selfWrap, publicKey)
        .catch(e => console.warn('[createGroup] self-invite non pubblicato:', e))
    }
  }

  return { group, groupKey }
}

export async function addMember(params: {
  group: Group
  newPubkey: string
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
  currentGroupKey?: GroupKey
}): Promise<void> {
  const { group, newPubkey, publicKey, loginMethod, nostrClient, currentGroupKey } = params
  assertCurrentOwner(publicKey)
  requireConfirmedGroup(group)
  const rosterCreatedAt = group.groupType === 'small' && nostrClient
    ? nextGroupTimestamp(group.groupId, 39101, publicKey) : undefined
  if (group.groupType === 'large' && group.access === 'open' && nostrClient && !currentGroupKey) {
    throw new Error(t('chat.error.sendFailed'))
  }
  const now = Math.floor(Date.now() / 1000)
  const newMember = { groupId: group.groupId, pubkey: newPubkey, role: 'member' as const, addedAt: now }
  // Closed groups rotate before admitting a member, preserving the history
  // boundary. Stage the candidate roster before writing that member or key.
  if (group.groupType === 'large' && nostrClient) {
    assertCurrentOwner(publicKey)
    if (group.access !== 'open') {
      await _rotateKey({ group, publicKey, loginMethod, nostrClient,
        candidateFromMembers: members => [...members.filter(member => member.pubkey !== newPubkey), newMember],
        commitMembership: () => upsertGroupMembers([newMember]) })
      return
    }
    if (currentGroupKey) {
      const stillCurrent = await guardPreparedGroup(group, publicKey)
      const activeKey = await getCurrentGroupKey(group.groupId)
      if (activeKey?.keyVersion !== currentGroupKey.keyVersion || activeKey.keyHex !== currentGroupKey.keyHex) {
        throw new Error(t('chat.error.sendFailed'))
      }
      const currentMembers = await getMembersForGroup(group.groupId)
      const candidate = [...currentMembers.filter(member => member.pubkey !== newPubkey), newMember]
      const prepared = await _prepareMemberList(group, currentGroupKey, candidate, loginMethod, publicKey)
      await withGroupMutation(group.groupId, async () => {
        await stillCurrent()
        await upsertGroupMembers([newMember])
        if (prepared) markLocalVersion(group.groupId, prepared.kind, prepared.created_at, publicKey)
      })
      const keyPayload = JSON.stringify({
        type: 'group_key', groupId: group.groupId, keyHex: currentGroupKey.keyHex,
        keyVersion: currentGroupKey.keyVersion, groupName: group.name, access: group.access,
      })
      const { toRecipient, toSelf } = await createGiftWrapsAny(keyPayload, publicKey, newPubkey, loginMethod)
      await publishForOwner(nostrClient, toRecipient, publicKey)
      await publishForOwner(nostrClient, toSelf, publicKey)
      await _publishPrepared(prepared, nostrClient, group.groupId, publicKey)
      return
    }
  }
  await upsertGroupMembers([newMember])
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return

  {
    // Tipo A: notifichiamo TUTTI i membri (esistenti + nuovo) con la lista
    // completa aggiornata, non solo il nuovo. Altrimenti i vecchi membri non
    // conoscono il nuovo e i loro messaggi (wrap per-membro) non gli arrivano.
    // Il ricevente applica la lista solo se il mittente è admin (anti-spoofing).
    const memberMap = new Map<string, 'admin' | 'member'>()
    for (const m of group.members) memberMap.set(m.pubkey, m.role)
    memberMap.set(newPubkey, memberMap.get(newPubkey) ?? 'member')
    const fullMembers = [...memberMap].map(([pubkey, role]) => ({ pubkey, role }))
    const invitePayload = JSON.stringify({
      type: 'group_invite', groupId: group.groupId, groupName: group.name,
      picture: group.picture, access: group.access, rosterVersion: rosterCreatedAt,
      members: fullMembers
    })
    const recipients = [...new Set([...fullMembers.map(m => m.pubkey), publicKey])]
    for (const recipient of recipients) {
      const { toRecipient } = await createGiftWrapsAny(invitePayload, publicKey, recipient, loginMethod, undefined, undefined, undefined, rosterCreatedAt)
      await publishForOwner(nostrClient, toRecipient, publicKey)
    }
  }
}

// Aggiorna nome/foto del gruppo (solo admin) e propaga ai membri:
// - Tipo B: ri-pubblica il metadata kind:39100 cifrato con la group key.
// - Tipo A: ri-manda il group_invite aggiornato (nome+foto+lista) a tutti.
// Il ricevente applica solo se il mittente è admin (vedi ChatLayout).
export async function updateGroupMetadata(params: {
  group: Group
  name: string
  picture?: string
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
}): Promise<Group> {
  const { group, publicKey, loginMethod, nostrClient } = params
  assertCurrentOwner(publicKey)
  requireConfirmedGroup(group)
  const rosterCreatedAt = group.groupType === 'small' && nostrClient
    ? nextGroupTimestamp(group.groupId, 39101, publicKey) : undefined
  const name = params.name.trim() || group.name
  const picture = params.picture
  const updated: Group = { ...group, name, picture }

  const stillCurrent = group.groupType === 'large' && nostrClient
    ? await guardPreparedGroup(group, publicKey) : null
  const key = group.groupType === 'large' && nostrClient ? await getCurrentGroupKey(group.groupId) : null
  if (stillCurrent && !key) throw new Error(t('chat.error.sendFailed'))
  const prepared = key ? await _prepareMetadata(updated, key, loginMethod, publicKey) : null
  const { members: _m, ...rec } = updated
  if (stillCurrent) {
    await withGroupMutation(group.groupId, async () => {
      await stillCurrent()
      const latest = await getGroupById(group.groupId)
      assertCurrentOwner(publicKey)
      if (!latest) throw new Error(t('chat.error.sendFailed'))
      await upsertGroup({ ...latest, name, picture })
      if (prepared) markLocalVersion(group.groupId, prepared.kind, prepared.created_at, publicKey)
    })
  } else {
    assertCurrentOwner(publicKey)
    await upsertGroup(rec)
  }
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return updated

  if (group.groupType === 'large') {
    await _publishPrepared(prepared, nostrClient, group.groupId, publicKey)
  } else {
    const invitePayload = JSON.stringify({
      type: 'group_invite', groupId: group.groupId, groupName: name,
      // null esplicito = foto rimossa (distinto da chiave assente = invariata).
      picture: picture ?? null,
      rosterVersion: rosterCreatedAt,
      members: group.members.map(m => ({ pubkey: m.pubkey, role: m.role }))
    })
    const recipients = [...new Set([...group.members.map(m => m.pubkey), publicKey])]
    for (const recipient of recipients) {
      const { toRecipient } = await createGiftWrapsAny(invitePayload, publicKey, recipient, loginMethod, undefined, undefined, undefined, rosterCreatedAt)
      await publishForOwner(nostrClient, toRecipient, publicKey)
    }
  }
  return updated
}

/**
 * Avvisa CHI e' stato rimosso. Senza, il suo client continua a mostrargli il gruppo:
 * scrive, il messaggio parte, gli altri lo scartano in silenzio e lui non vede alcun
 * errore. Il ricevente accetta solo da un admin (vedi ChatLayout).
 */
async function _notifyRemoved(
  groupId: string,
  removedPubkey: string,
  publicKey: string,
  loginMethod: LoginMethod,
  nostrClient: NostrClient,
  createdAt?: number,
): Promise<void> {
  const payload = JSON.stringify({ type: 'group_removed', groupId })
  const { toRecipient } = await createGiftWrapsAny(payload, publicKey, removedPubkey, loginMethod, undefined, undefined, undefined, createdAt)
  await publishForOwner(nostrClient, toRecipient, publicKey)
}

/**
 * Comunica agli admin che stiamo uscendo dal gruppo.
 *
 * Perché serve: uscire era un'operazione puramente LOCALE. Nessuno veniva
 * informato e, in un gruppo Tipo B, la chiave non veniva ruotata, quindi chi se
 * ne andava continuava a decifrare ogni messaggio successivo per sempre, solo
 * ascoltando i kind:1060 che sono pubblici sui relay. Ai membri rimasti non
 * arrivava alcun segnale. Il meccanismo di rotazione esisteva già, ma era
 * collegato solo alla rimozione decisa da un admin.
 *
 * Best-effort: se la pubblicazione fallisce si esce lo stesso. Restare in un
 * gruppo che si è deciso di lasciare sarebbe la conseguenza peggiore, e la
 * rotazione manuale resta disponibile all'admin.
 */
export async function notifyLeaving(params: {
  group: Group
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
}): Promise<void> {
  const { group, publicKey, loginMethod, nostrClient } = params
  if (group.unconfirmed) return
  if (!nostrClient) return
  const admins = group.members
    .filter(m => m.role === 'admin' && m.pubkey !== publicKey)
    .map(m => m.pubkey)
  if (admins.length === 0) return

  const payload = JSON.stringify({ type: 'group_leave', groupId: group.groupId })
  for (const admin of admins) {
    const { toRecipient } = await createGiftWrapsAny(payload, publicKey, admin, loginMethod)
    await publishForOwner(nostrClient, toRecipient, publicKey)
  }
}

export async function removeMember(params: {
  group: Group
  pubkeyToRemove: string
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
}): Promise<GroupKey | null> {
  const { group, pubkeyToRemove, publicKey, loginMethod, nostrClient } = params
  assertCurrentOwner(publicKey)
  requireConfirmedGroup(group)
  const rosterCreatedAt = group.groupType === 'small' && nostrClient
    ? nextGroupTimestamp(group.groupId, 39101, publicKey) : undefined
  if (group.groupType === 'large' && nostrClient) {
    assertCurrentOwner(publicKey)
    const rotated = await _rotateKey({ group, publicKey, loginMethod, nostrClient,
      excludePubkey: pubkeyToRemove,
      candidateFromMembers: members => members.filter(member => member.pubkey !== pubkeyToRemove),
      commitMembership: () => removeGroupMember(group.groupId, pubkeyToRemove) })
    await _notifyRemoved(group.groupId, pubkeyToRemove, publicKey, loginMethod, nostrClient).catch(() => {})
    return rotated
  }
  await removeGroupMember(group.groupId, pubkeyToRemove)
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return null
  // Tipo A: dopo la rimozione locale, propaga la lista aggiornata ai membri
  // RESTANTI via group_invite (stesso canale di addMember/updateGroupMetadata).
  // I ricevitori aggiornati applicano la lista replace-style (vedi
  // database.replaceGroupMembers) e smettono di wrappare i messaggi per
  // l'ex-membro; in ricezione scartano i suoi rumor (gate membership in
  // ChatLayout). Compatibilità: i client vecchi degradano in silenzio, continuano
  // a inviare al rimosso finché non aggiornano, perché applicano la lista in
  // modalità add-only.
  const remaining = await getMembersForGroup(group.groupId)
  const invitePayload = JSON.stringify({
    type: 'group_invite', groupId: group.groupId, groupName: group.name,
    picture: group.picture, access: group.access, rosterVersion: rosterCreatedAt,
    members: remaining.map(m => ({ pubkey: m.pubkey, role: m.role }))
  })
  const recipients = [...new Set([...remaining.map(m => m.pubkey), publicKey])]
  for (const recipient of recipients) {
    const { toRecipient } = await createGiftWrapsAny(invitePayload, publicKey, recipient, loginMethod, undefined, undefined, undefined, rosterCreatedAt)
    await publishForOwner(nostrClient, toRecipient, publicKey)
  }
  await _notifyRemoved(group.groupId, pubkeyToRemove, publicKey, loginMethod, nostrClient, rosterCreatedAt).catch(() => {})
  return null
}

export async function rotateGroupKey(params: {
  group: Group
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient | null
}): Promise<GroupKey | null> {
  const { group, publicKey, loginMethod, nostrClient } = params
  assertCurrentOwner(publicKey)
  requireConfirmedGroup(group)
  if (group.groupType !== 'large' || !nostrClient) return null
  return _rotateKey({ group, publicKey, loginMethod, nostrClient })
}

export function generateInviteLink(group: Group): string {
  const adminPubkey = group.members.find(m => m.role === 'admin')?.pubkey
  const namePart = `&name=${encodeURIComponent(group.name)}`
  const adminPart = adminPubkey ? `&admin=${adminPubkey}` : ''
  // HashRouter: la rotta sta dopo il '#' → /#/group/join?... (vedi main.tsx).
  //
  // Fix privacy: la group key NON viaggia più nel link (&key=...). Un URL finisce
  // in cronologia browser (spesso sincronizzata su cloud), screenshot, preview
  // delle app di condivisione: chiunque lo veda leggeva TUTTI i messaggi del
  // gruppo. Ora anche i gruppi "open" passano dal flusso join_request → l'admin
  // approva e la chiave arriva in un gift wrap NIP-17 cifrato per il nuovo
  // membro. GroupJoinPage resta compatibile con i vecchi link contenenti &key.
  return `${getBackendOrigin()}/#/group/join?id=${group.groupId}${namePart}${adminPart}`
}

// --- Helpers privati ---

async function _prepareMemberList(
  group: Group,
  groupKey: GroupKey,
  members: GroupMember[],
  loginMethod: LoginMethod,
  ownerPubkey: string,
): Promise<Event | null> {
  const membersJson = JSON.stringify({
    groupId: group.groupId,
    keyVersion: groupKey.keyVersion,
    members: members.map(m => ({ pubkey: m.pubkey, role: m.role }))
  })
  const template: EventTemplate = {
    kind: 39101,
    content: encryptGroupMessage(membersJson, groupKey.keyHex),
    created_at: nextGroupTimestamp(group.groupId, 39101, ownerPubkey),
    tags: [['g', group.groupId], ['d', group.groupId]]
  }
  return _signPrepared(template, loginMethod, ownerPubkey)
}

async function _rotateKey(params: {
  group: Group
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient
  excludePubkey?: string
  candidateFromMembers?: (members: GroupMember[]) => GroupMember[]
  commitMembership?: () => Promise<void>
}): Promise<GroupKey> {
  const { group, publicKey, loginMethod, nostrClient, excludePubkey } = params
  const stillCurrent = await guardPreparedGroup(group, publicKey)
  const newKeyHex = generateGroupKey()

  // La versione si deriva dalle chiavi REALMENTE memorizzate, non da
  // `group.keyVersion`.
  //
  // Quel campo lo aggiornavano i chiamanti via `updateGroup`, che scrive solo
  // nello store in memoria e non su Dexie: dopo un reload tornava al valore
  // persistito, e la rotazione successiva rigenerava una versione GIÀ ESISTENTE.
  // A quel punto `evaluateIncomingGroupKey` la rifiuta come `duplicate-version`
  //, correttamente, e la rotazione non arriva a nessuno, in silenzio.
  //
  // `getAllGroupKeys` è la stessa fonte che il RICEVENTE usa per decidere se una
  // versione è nuova: derivare da lì significa che le due parti non possono più
  // essere in disaccordo.
  const conosciute = await getAllGroupKeys(group.groupId)
  const massima = conosciute.reduce((max, k) => Math.max(max, k.keyVersion), group.keyVersion ?? 1)
  const version = massima + 1

  assertCurrentOwner(publicKey)
  const currentMembers = await getMembersForGroup(group.groupId)
  const members = params.candidateFromMembers?.(currentMembers) ?? currentMembers
  const recipients = members.filter(m => m.pubkey !== publicKey && m.pubkey !== excludePubkey)
  const newGroupKey: GroupKey = { groupId: group.groupId, keyVersion: version, keyHex: newKeyHex }
  const prepared = await _prepareMemberList(group, newGroupKey, members, loginMethod, publicKey)
  await withGroupMutation(group.groupId, async () => {
    await stillCurrent()
    await params.commitMembership?.()
    assertCurrentOwner(publicKey)
    await upsertGroupKey(newGroupKey)
    const rec = await getGroupById(group.groupId)
    assertCurrentOwner(publicKey)
    if (rec) await upsertGroup({ ...rec, keyVersion: version })
    if (prepared) markLocalVersion(group.groupId, prepared.kind, prepared.created_at, publicKey)
  })

  const keyPayload = JSON.stringify({
    type: 'group_key',
    groupId: group.groupId,
    keyHex: newKeyHex,
    keyVersion: version,
    groupName: group.name
  })
  for (const member of recipients) {
    const { toRecipient, toSelf } = await createGiftWrapsAny(keyPayload, publicKey, member.pubkey, loginMethod)
    await publishForOwner(nostrClient, toRecipient, publicKey)
    await publishForOwner(nostrClient, toSelf, publicKey)
  }
  await _publishPrepared(prepared, nostrClient, group.groupId, publicKey)
  return newGroupKey
}

async function _prepareMetadata(
  group: Group,
  groupKey: GroupKey,
  loginMethod: LoginMethod,
  ownerPubkey: string,
): Promise<Event | null> {
  const metadataJson = JSON.stringify({
    groupId: group.groupId, name: group.name,
    // null esplicito = foto rimossa (distinto da chiave assente = invariata).
    picture: group.picture ?? null,
    groupType: group.groupType, access: group.access,
    keyVersion: groupKey.keyVersion, createdAt: group.createdAt
  })
  const template: EventTemplate = {
    kind: 39100,
    content: encryptGroupMessage(metadataJson, groupKey.keyHex),
    created_at: nextGroupTimestamp(group.groupId, 39100, ownerPubkey),
    tags: [['g', group.groupId], ['d', group.groupId]]
  }
  return _signPrepared(template, loginMethod, ownerPubkey)
}


async function _signPrepared(template: EventTemplate, loginMethod: LoginMethod, owner: string): Promise<Event | null> {
  try {
    const event = await signEventTemplate(template, loginMethod)
    assertCurrentOwner(owner)
    return event
  } catch (error) {
    if (isGroupSignerTimestampError(error)) throw error
    assertCurrentOwner(owner)
    // Preserve the existing soft failure for unavailable metadata signers.
    console.warn('[group] control event signing failed:', error)
    return null
  }
}

async function _publishPrepared(event: Event | null, client: NostrClient, groupId: string, owner: string): Promise<void> {
  if (!event) return
  assertCurrentOwner(owner)
  try {
    await publishForOwner(client, event, owner)
  } catch (error) {
    if (isGroupSignerTimestampError(error)) throw error
    assertCurrentOwner(owner)
    console.warn('[group] control event publication failed:', groupId, error)
  }
}
