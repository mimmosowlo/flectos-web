import type { Event, EventTemplate } from 'nostr-tools'
import { randomUUID } from '../uuid'
import { t } from '../../i18n'
import { useAuthStore } from '../../store/authStore'
import { nextGroupTimestamp } from './groupTimestamp'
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

  let groupKey: GroupKey | null = null

  if (groupType === 'large') {
    const keyHex = generateGroupKey()
    groupKey = { groupId, keyVersion: 1, keyHex }
    await upsertGroupKey(groupKey)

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
      await _publishMetadata(group, groupKey, loginMethod, nostrClient, publicKey)
        .catch(e => console.warn('[createGroup] publish 39100 fallita, si riprova al prossimo aggiornamento:', e))
      await _publishMemberList(group, groupKey, loginMethod, nostrClient, publicKey)
        .catch(e => console.warn('[createGroup] publish 39101 fallita, si riprova al prossimo aggiornamento:', e))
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
  await upsertGroupMembers([{ groupId: group.groupId, pubkey: newPubkey, role: 'member', addedAt: now }])
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return

  // F-14, confine dello storico all'ingresso.
  //
  // Consegnare la chiave CORRENTE a chi entra gli dà, in un colpo solo, tutto
  // ciò che è stato scritto dall'ultima rotazione in poi: i kind:1060 stanno sui
  // relay pubblici e la sottoscrizione parte da `since: 0`. Con l'uscita che ora
  // ruota (F-07), questo era il lato opposto rimasto scoperto, e nessuno lo
  // diceva né a chi entra né a chi c'era già.
  //
  // Rimedio: si RUOTA, così il nuovo arrivato riceve una chiave che non ha mai
  // cifrato nulla. Non è un filtro lato client, quello sarebbe cosmetico, visto
  // che con la chiave in mano chiunque può interrogare i relay da sé, è un
  // confine crittografico.
  //
  // MA SOLO PER I GRUPPI CHIUSI. In un gruppo aperto l'adesione è automatica
  // (join_request → addMember senza intervento umano): ruotare a ogni ingresso
  // significherebbe che N richieste da N chiavi usa-e-getta costano 2N² gift
  // wrap all'admin. Chiuderei un problema di riservatezza aprendo un'amplificazione,
  // e in un gruppo dove entra chiunque lo storico non è comunque un segreto.
  const ruotaAllIngresso = group.groupType === 'large' && group.access !== 'open' && !!nostrClient

  if (ruotaAllIngresso) {
    // Il nuovo membro è già nella lista (upsertGroupMembers sopra), quindi la
    // rotazione consegna la chiave nuova a lui e a tutti gli altri. Le versioni
    // precedenti restano solo a chi le aveva: lo storico non si perde per loro.
    await _rotateKey({ group, publicKey, loginMethod, nostrClient: nostrClient!, excludePubkey: undefined })
    return
  }

  if (group.groupType === 'large' && currentGroupKey) {
    const keyPayload = JSON.stringify({
      type: 'group_key',
      groupId: group.groupId,
      keyHex: currentGroupKey.keyHex,
      keyVersion: currentGroupKey.keyVersion,
      groupName: group.name,
      access: group.access
    })
    const { toRecipient, toSelf } = await createGiftWrapsAny(keyPayload, publicKey, newPubkey, loginMethod)
    await publishForOwner(nostrClient, toRecipient, publicKey)
    await publishForOwner(nostrClient, toSelf, publicKey)
    await _publishMemberList(group, currentGroupKey, loginMethod, nostrClient, publicKey)
  } else {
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

  const { members: _m, ...rec } = updated
  await upsertGroup(rec)
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return updated

  if (group.groupType === 'large') {
    const key = await getCurrentGroupKey(group.groupId)
    if (key) await _publishMetadata(updated, key, loginMethod, nostrClient, publicKey)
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
  await removeGroupMember(group.groupId, pubkeyToRemove)
  markLocalVersion(group.groupId, 39101, rosterCreatedAt, publicKey)
  if (!nostrClient) return null
  if (group.groupType === 'large') {
    const rotated = await _rotateKey({ group, publicKey, loginMethod, nostrClient, excludePubkey: pubkeyToRemove })
    // Anche nel Tipo B: la rotazione della chiave lo taglia fuori ma non glielo dice.
    await _notifyRemoved(group.groupId, pubkeyToRemove, publicKey, loginMethod, nostrClient).catch(() => {})
    return rotated
  }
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
  return `${window.location.origin}/#/group/join?id=${group.groupId}${namePart}${adminPart}`
}

// --- Helpers privati ---

async function _publishMemberList(
  group: Group,
  groupKey: GroupKey,
  loginMethod: LoginMethod,
  nostrClient: NostrClient,
  ownerPubkey: string,
): Promise<void> {
  if (group.groupType !== 'large') return
  const members = await getMembersForGroup(group.groupId)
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
  markLocalVersion(group.groupId, template.kind, template.created_at, ownerPubkey)
  try {
    const event = await signEventTemplate(template, loginMethod)
    await publishForOwner(nostrClient, event as Event, ownerPubkey)
  } catch { /* non critico */ }
}

async function _rotateKey(params: {
  group: Group
  publicKey: string
  loginMethod: LoginMethod
  nostrClient: NostrClient
  excludePubkey?: string
}): Promise<GroupKey> {
  const { group, publicKey, loginMethod, nostrClient, excludePubkey } = params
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
  const newGroupKey: GroupKey = { groupId: group.groupId, keyVersion: version, keyHex: newKeyHex }
  await upsertGroupKey(newGroupKey)

  // Persiste anche sul record del gruppo, così il valore sopravvive al reload.
  const rec = await getGroupById(group.groupId)
  assertCurrentOwner(publicKey)
  if (rec) await upsertGroup({ ...rec, keyVersion: version })

  const members = await getMembersForGroup(group.groupId)
  const recipients = members.filter(m => m.pubkey !== publicKey && m.pubkey !== excludePubkey)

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
  await _publishMemberList(group, newGroupKey, loginMethod, nostrClient, publicKey)
  return newGroupKey
}

async function _publishMetadata(
  group: Group,
  groupKey: GroupKey,
  loginMethod: LoginMethod,
  nostrClient: NostrClient,
  ownerPubkey: string,
): Promise<void> {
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
  markLocalVersion(group.groupId, template.kind, template.created_at, ownerPubkey)
  try {
    const event = await signEventTemplate(template, loginMethod)
    await publishForOwner(nostrClient, event as Event, ownerPubkey)
  } catch { /* non critico per la creazione del gruppo */ }
}
