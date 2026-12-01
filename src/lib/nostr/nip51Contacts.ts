// Rubrica NIP-51 (kind:30000, "follow set"), sync cross-device CIFRATO.
//
// Privacy (postura stretta): i pubkey NON vanno mai nei tag pubblici, la contact
// list pubblica (kind:3 o `p` in chiaro) rivelerebbe il tuo grafo sociale. Vanno in
// un array `[["p", <hex>], ...]` stringificato e cifrato NIP-44 self-encrypt nel
// `content`. L'unico tag pubblico è `["d", "flectos-contacts"]`, richiesto per
// l'addressability del parameterized-replaceable: rivela solo che HAI una rubrica
// Flectos, non chi contiene. La regola "private items nel content" di NIP-51 è
// generale e si applica anche ai follow set. Vedi anche lib/nostr/nip51Mute.
//
// Feature opt-in (settingsStore.syncContacts, default OFF). Stessa semantica del
// mute sync: republish autoritativo su add/remove, pull adotta il remoto al login,
// merge-union all'attivazione per non azzerare la rubrica di un altro device.

import { type EventTemplate } from 'nostr-tools'
import { SimplePool } from './pool'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useContactsStore } from '../../store/contactsStore'
import { useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { signEventAny, encryptSelf, decryptSelf } from './nip51Mute'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

const CONTACTS_KIND = 30000
const CONTACTS_D = 'flectos-contacts'

/** Pubblica la rubrica (kind:30000) coi pubkey cifrati nel content, `d` pubblico. */
export async function publishContactList(
  pubkey: string,
  contacts: string[],
  loginMethod: LoginMethod
): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error(t('errors.noRelay'))

  const privateTags = contacts.map((p) => ['p', p])
  const content = await encryptSelf(JSON.stringify(privateTags), pubkey, loginMethod)

  const tmpl: EventTemplate = {
    kind: CONTACTS_KIND,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['d', CONTACTS_D]], // solo il d-tag pubblico: non riveliamo i contatti
  }
  const signed = await signEventAny(tmpl, loginMethod)

  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) {
      throw new Error(t('errors.noRelayAccepted.contacts'))
    }
  } finally {
    pool.close(relays)
  }
}

/**
 * Fetcha l'ultima rubrica (kind:30000, d=flectos-contacts) e ne estrae i pubkey.
 * null se non esiste o non è decifrabile (NIP-04 legacy / errore): il chiamante
 * NON deve sovrascrivere lo stato locale.
 */
export async function fetchContactList(
  pubkey: string,
  loginMethod: LoginMethod
): Promise<string[] | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null

  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, {
      kinds: [CONTACTS_KIND],
      authors: [pubkey],
      '#d': [CONTACTS_D],
    })
    if (!ev) return null
    // Anti-rollback (fix F4): come la mute list, un relay può ri-servire una
    // vecchia versione firmata del replaceable. Solo versioni strettamente nuove.
    const syncKey = `${pubkey}:${CONTACTS_KIND}:${CONTACTS_D}`
    const sync = useReplaceableSyncStore.getState()
    if (!sync.shouldApply(syncKey, ev.created_at)) return null
    if (!ev.content) {
      sync.markApplied(syncKey, ev.created_at)
      return []
    }
    if (ev.content.includes('?iv=')) {
      console.debug('[nip51] rubrica in NIP-04 legacy, ignorata (solo NIP-44)')
      return null
    }
    const plaintext = await decryptSelf(ev.content, pubkey, loginMethod)
    const tags = JSON.parse(plaintext)
    if (!Array.isArray(tags)) return null
    const contacts = tags
      .filter((t) => Array.isArray(t) && t[0] === 'p' && typeof t[1] === 'string' && /^[0-9a-f]{64}$/.test(t[1]))
      .map((t) => t[1] as string)
    sync.markApplied(syncKey, ev.created_at)
    return Array.from(new Set(contacts))
  } catch (e) {
    console.debug('[nip51] fetch/decrypt rubrica fallito:', e)
    return null
  } finally {
    pool.close(relays)
  }
}

/** Republish autoritativo della rubrica locale. No-op se sync OFF. Fire-and-forget. */
export function pushContactList(pubkey: string, loginMethod: LoginMethod): void {
  if (!useSettingsStore.getState().syncContacts) return
  const contacts = useContactsStore.getState().listContacts(pubkey)
  publishContactList(pubkey, contacts, loginMethod).catch((e) =>
    console.debug('[nip51] push rubrica fallito:', e)
  )
}

/** Adotta la rubrica remota (last-write-wins) al login. No-op se sync OFF o niente remoto. */
export async function pullContactList(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  if (!useSettingsStore.getState().syncContacts) return
  const remote = await fetchContactList(pubkey, loginMethod)
  if (remote === null) return
  useContactsStore.getState().setContacts(pubkey, remote)
}

/** UNION locale+remota e republish all'attivazione, per non azzerare la rubrica di un altro device. */
export async function mergeAndPublishContactList(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  const local = useContactsStore.getState().listContacts(pubkey)
  const remote = await fetchContactList(pubkey, loginMethod)
  const union = Array.from(new Set([...local, ...(remote ?? [])]))
  useContactsStore.getState().setContacts(pubkey, union)
  await publishContactList(pubkey, union, loginMethod)
}
