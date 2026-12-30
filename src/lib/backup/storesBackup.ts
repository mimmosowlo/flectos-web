// Mapping delle tabelle di metadati tra gli store zustand persistiti (web) e le
// tabelle CANONICHE del formato di backup v2 (parità: Room su Android). Il web
// non ha queste tabelle in Dexie: vivono in localStorage (zustand persist),
// alcune scoped per owner pubkey, due (nickname, profili) condivise tra identità
// dello stesso browser, vedi note in fondo.
//
// Corrispondenze (web ↔ canonico ↔ Android):
//   nicknameStore.nicknames        ↔ contacts(pubkey,nickname)        ↔ ContactEntity
//   contactsStore.contacts[owner]  ↔ saved_contacts(pubkey,savedAt)   ↔ SavedContactEntity
//   blockStore.blocked[owner]      ↔ blocked_users(pubkey,blockedAt)  ↔ BlockedUserEntity
//   deletedMessagesStore.deleted[o]↔ deleted_messages(rumorId,deleter)↔ DeletedMessageEntity
//   ephemeralTimerStore.timers[o]  ↔ ephemeral_timers(peer,seconds,updatedAt) ↔ EphemeralTimerEntity
//   hiddenMessagesStore.hidden[o]  ↔ hidden_messages(messageId,ownerPubkey)   ↔ HiddenMessageEntity
//   profileStore.profiles          ↔ profiles(...)                    ↔ ProfileEntity

import { useNicknameStore } from '../../store/nicknameStore'
import { useContactsStore } from '../../store/contactsStore'
import { useBlockStore } from '../../store/blockStore'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useEphemeralTimerStore } from '../../store/ephemeralTimerStore'
import { useHiddenMessagesStore, HIDDEN_MAX_PER_OWNER } from '../../store/hiddenMessagesStore'
import { usePinnedMessagesStore } from '../../store/pinnedMessagesStore'
import { useProfileStore } from '../../store/profileStore'
import type { NostrProfile } from '../../types/nostr'
import type {
  CanonicalTables,
  CanonicalContact,
  CanonicalProfile,
  CanonicalBlockedUser,
  CanonicalDeletedMessage,
  CanonicalEphemeralTimer,
  CanonicalSavedContact,
  CanonicalHiddenMessage,
  CanonicalPinnedMessage,
} from './canonical'

export type CanonicalStoresDump = Pick<
  CanonicalTables,
  'contacts' | 'profiles' | 'blocked_users' | 'deleted_messages' | 'ephemeral_timers' | 'saved_contacts' | 'hidden_messages' | 'pinned_messages'
>

/** Dump dei metadati dell'identità corrente in righe canoniche. */
export function dumpCanonicalStores(pubkey: string): CanonicalStoresDump {
  const owner = pubkey.toLowerCase()

  const nicknames = useNicknameStore.getState().nicknames
  const contacts: CanonicalContact[] = Object.entries(nicknames)
    .filter(([pk, nick]) => /^[0-9a-f]{64}$/i.test(pk) && typeof nick === 'string' && nick.trim() !== '')
    .map(([pk, nickname]) => ({ pubkey: pk.toLowerCase(), nickname }))

  const profiles: CanonicalProfile[] = Object.values(useProfileStore.getState().profiles)
    .filter((p): p is NostrProfile => !!p && typeof p.pubkey === 'string')
    .map((p) => {
      const out: CanonicalProfile = { pubkey: p.pubkey.toLowerCase() }
      if (p.name != null) out.name = p.name
      if (p.display_name != null) out.displayName = p.display_name
      if (p.picture != null) out.picture = p.picture
      if (p.about != null) out.about = p.about
      if (p.nip05 != null) out.nip05 = p.nip05
      if (p.nip05Verified != null) out.nip05Verified = p.nip05Verified
      if (typeof p.fetchedAt === 'number') out.fetchedAt = p.fetchedAt
      return out
    })

  const blocked_users: CanonicalBlockedUser[] = useBlockStore.getState().listBlocked(owner)
    .map((pk) => ({ pubkey: pk, blockedAt: 0 }))

  // FL-37: per un rumorId possono coesistere PIÙ richiedenti (il fatto dell'autore
  // non è cancellabile da un estraneo), quindi il dump è una riga per coppia —
  // che è già il formato canonico letto dal restore e dalla controparte Android.
  const deletedMap = useDeletedMessagesStore.getState().deleted[owner] ?? {}
  const deleted_messages: CanonicalDeletedMessage[] = Object.entries(deletedMap)
    .flatMap(([rumorId, deleter]) => (Array.isArray(deleter) ? deleter : []).map((deleterPubkey) => ({ rumorId, deleterPubkey })))

  const timerMap = useEphemeralTimerStore.getState().timers[owner] ?? {}
  const ephemeral_timers: CanonicalEphemeralTimer[] = Object.entries(timerMap)
    .map(([peerPubkey, entry]) => ({ peerPubkey, seconds: entry.seconds, updatedAt: entry.ts }))

  const saved_contacts: CanonicalSavedContact[] = useContactsStore.getState().listContacts(owner)
    .map((pk) => ({ pubkey: pk, savedAt: 0 }))

  const hidden_messages: CanonicalHiddenMessage[] = (useHiddenMessagesStore.getState().hidden[owner] ?? [])
    .map((messageId) => ({ messageId, ownerPubkey: owner }))

  const pinnedByConv = usePinnedMessagesStore.getState().pins[owner] ?? {}
  const pinned_messages: CanonicalPinnedMessage[] = Object.entries(pinnedByConv).flatMap(
    ([conversationId, convMap]) =>
      Object.values(convMap).map((entry) => ({
        conversationId,
        targetId: entry.targetId,
        pinned: entry.pinned,
        updatedAt: entry.updatedAt,
        pinnedBy: entry.pinnedBy,
      })),
  )

  return { contacts, profiles, blocked_users, deleted_messages, ephemeral_timers, saved_contacts, hidden_messages, pinned_messages }
}

function _isHex64(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{64}$/i.test(s)
}

/**
 * MERGE dei metadati canonici negli store (parità della semantica Android: le
 * tabelle di metadati sono UPSERT, il backup rinfresca il valore; nessuna
 * tabella viene mai svuotata). Righe malformate: scartate singolarmente.
 * `pubkey` = identità corrente (già validata a monte come owner del backup).
 */
export function mergeCanonicalStores(pubkey: string, tables: CanonicalTables): void {
  const owner = pubkey.toLowerCase()

  if (Array.isArray(tables.contacts)) {
    const incoming: Record<string, string> = {}
    for (const row of tables.contacts) {
      if (row && _isHex64(row.pubkey) && typeof row.nickname === 'string' && row.nickname.trim() !== '') {
        incoming[row.pubkey.toLowerCase()] = row.nickname
      }
    }
    if (Object.keys(incoming).length) {
      useNicknameStore.setState((s) => ({ nicknames: { ...s.nicknames, ...incoming } }))
    }
  }

  if (Array.isArray(tables.profiles)) {
    const { setProfile } = useProfileStore.getState()
    for (const row of tables.profiles) {
      if (!row || !_isHex64(row.pubkey)) continue
      const p: NostrProfile = { pubkey: row.pubkey.toLowerCase(), fetchedAt: row.fetchedAt ?? 0 }
      if (row.name != null) p.name = row.name
      if (row.displayName != null) p.display_name = row.displayName
      if (row.picture != null) p.picture = row.picture
      if (row.about != null) p.about = row.about
      if (row.nip05 != null) p.nip05 = row.nip05
      if (row.nip05Verified != null) p.nip05Verified = row.nip05Verified
      setProfile(p)
    }
  }

  if (Array.isArray(tables.blocked_users)) {
    const incoming = tables.blocked_users
      .filter((r) => r && _isHex64(r.pubkey))
      .map((r) => r.pubkey.toLowerCase())
    if (incoming.length) {
      const store = useBlockStore.getState()
      store.setBlocked(owner, Array.from(new Set([...store.listBlocked(owner), ...incoming])))
    }
  }

  if (Array.isArray(tables.deleted_messages)) {
    const { markDeleted } = useDeletedMessagesStore.getState()
    for (const row of tables.deleted_messages) {
      if (row && typeof row.rumorId === 'string' && _isHex64(row.deleterPubkey)) {
        markDeleted(owner, row.rumorId, row.deleterPubkey.toLowerCase())
      }
    }
  }

  if (Array.isArray(tables.ephemeral_timers)) {
    const { setTimer } = useEphemeralTimerStore.getState()
    for (const row of tables.ephemeral_timers) {
      if (row && _isHex64(row.peerPubkey) && typeof row.seconds === 'number' && typeof row.updatedAt === 'number') {
        // setTimer applica già la guardia last-write-wins su updatedAt.
        setTimer(owner, row.peerPubkey.toLowerCase(), row.seconds, row.updatedAt)
      }
    }
  }

  if (Array.isArray(tables.saved_contacts)) {
    const incoming = tables.saved_contacts
      .filter((r) => r && _isHex64(r.pubkey))
      .map((r) => r.pubkey.toLowerCase())
    if (incoming.length) {
      const store = useContactsStore.getState()
      store.setContacts(owner, Array.from(new Set([...store.listContacts(owner), ...incoming])))
    }
  }

  if (Array.isArray(tables.hidden_messages)) {
    const incoming = tables.hidden_messages
      .filter((r) => r && typeof r.messageId === 'string' && r.messageId !== '')
      .map((r) => r.messageId)
    if (incoming.length) {
      useHiddenMessagesStore.setState((s) => {
        const cur = s.hidden[owner] ?? []
        const merged = Array.from(new Set([...cur, ...incoming]))
        const capped = merged.length > HIDDEN_MAX_PER_OWNER ? merged.slice(merged.length - HIDDEN_MAX_PER_OWNER) : merged
        return { hidden: { ...s.hidden, [owner]: capped } }
      })
    }
  }

  if (Array.isArray(tables.pinned_messages)) {
    const { applyPin } = usePinnedMessagesStore.getState()
    for (const row of tables.pinned_messages) {
      if (
        row &&
        typeof row.conversationId === 'string' && row.conversationId.trim() !== '' &&
        typeof row.targetId === 'string' && row.targetId.trim() !== '' &&
        typeof row.pinned === 'boolean' &&
        typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) &&
        typeof row.pinnedBy === 'string'
      ) {
        applyPin(owner, row.conversationId, row.targetId, row.pinned, row.updatedAt, row.pinnedBy)
      }
    }
  }
}
