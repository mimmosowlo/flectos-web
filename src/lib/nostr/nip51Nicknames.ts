// Sync cross-device dei soprannomi (nickname per-contatto), CIFRATO verso sé.
//
// I nickname sono petname privati (come li vedi TU quel contatto): non devono
// finire in chiaro sui relay. Li mettiamo in una mappa { <pubkey_hex>: <nome> }
// stringificata e cifrata NIP-44 self-encrypt nel `content` di un evento NIP-78
// (kind:30078, application-specific data). L'unico tag pubblico è
// `["d", "flectos/nicknames"]`, richiesto per l'addressability del replaceable:
// rivela solo che HAI dei soprannomi Flectos, non chi o come li chiami.
//
// Feature opt-in (settingsStore.syncNicknames, default OFF). Stessa semantica di
// nip51Contacts: republish autoritativo su modifica, pull adotta il remoto al
// login, merge all'attivazione per non perdere i nickname di un altro device.

import { type EventTemplate } from 'nostr-tools'
import { SimplePool } from './pool'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { signEventAny, encryptSelf, decryptSelf } from './nip51Mute'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

const NICKNAMES_KIND = 30078
const NICKNAMES_D = 'flectos/nicknames'
const HEX64 = /^[0-9a-f]{64}$/i

// Normalizza una mappa grezza: tiene solo chiavi pubkey-hex e valori stringa non vuoti.
export function sanitizeNicknames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (HEX64.test(k) && typeof v === 'string' && v.trim()) out[k.toLowerCase()] = v.trim()
  }
  return out
}

/** Pubblica la mappa dei nickname (kind:30078) cifrata nel content, `d` pubblico. */
export async function publishNicknames(
  pubkey: string,
  nicknames: Record<string, string>,
  loginMethod: LoginMethod
): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error(t('errors.noRelay'))

  const content = await encryptSelf(JSON.stringify(sanitizeNicknames(nicknames)), pubkey, loginMethod)
  const tmpl: EventTemplate = {
    kind: NICKNAMES_KIND,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['d', NICKNAMES_D]], // solo il d-tag pubblico: non riveliamo i soprannomi
  }
  const signed = await signEventAny(tmpl, loginMethod)

  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) {
      throw new Error(t('errors.noRelayAccepted.nicknames'))
    }
  } finally {
    pool.close(relays)
  }
}

/**
 * Fetcha l'ultima mappa nickname (kind:30078, d=flectos/nicknames). null se non
 * esiste o non è decifrabile (NIP-04 legacy / errore): il chiamante NON deve
 * sovrascrivere lo stato locale.
 */
export async function fetchNicknames(
  pubkey: string,
  loginMethod: LoginMethod
): Promise<Record<string, string> | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null

  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, {
      kinds: [NICKNAMES_KIND],
      authors: [pubkey],
      '#d': [NICKNAMES_D],
    })
    if (!ev) return null
    // Anti-rollback (fix F4): come la mute list, un relay può ri-servire una
    // vecchia versione firmata del replaceable. Solo versioni strettamente nuove.
    const syncKey = `${pubkey}:${NICKNAMES_KIND}:${NICKNAMES_D}`
    const sync = useReplaceableSyncStore.getState()
    if (!sync.shouldApply(syncKey, ev.created_at)) return null
    if (!ev.content) {
      sync.markApplied(syncKey, ev.created_at)
      return {}
    }
    if (ev.content.includes('?iv=')) {
      console.debug('[nip51] nickname in NIP-04 legacy, ignorati (solo NIP-44)')
      return null
    }
    const plaintext = await decryptSelf(ev.content, pubkey, loginMethod)
    const nicknames = sanitizeNicknames(JSON.parse(plaintext))
    sync.markApplied(syncKey, ev.created_at)
    return nicknames
  } catch (e) {
    console.debug('[nip51] fetch/decrypt soprannomi fallito:', e)
    return null
  } finally {
    pool.close(relays)
  }
}

/** Republish autoritativo dei nickname locali. No-op se sync OFF. Fire-and-forget. */
export function pushNicknames(pubkey: string, loginMethod: LoginMethod): void {
  if (!useSettingsStore.getState().syncNicknames) return
  const nicknames = useNicknameStore.getState().nicknames
  publishNicknames(pubkey, nicknames, loginMethod).catch((e) =>
    console.debug('[nip51] push soprannomi fallito:', e)
  )
}

/** Adotta i nickname remoti (last-write-wins) al login. No-op se sync OFF o niente remoto. */
export async function pullNicknames(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  if (!useSettingsStore.getState().syncNicknames) return
  const remote = await fetchNicknames(pubkey, loginMethod)
  if (remote === null) return
  useNicknameStore.getState().setNicknames(remote)
}

/**
 * MERGE locale+remoto e republish all'attivazione, per non perdere i nickname di un
 * altro device. In caso di conflitto sulla stessa pubkey vince il LOCALE (quello che
 * vedi ora su questo dispositivo).
 */
export async function mergeAndPublishNicknames(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  const local = useNicknameStore.getState().nicknames
  const remote = (await fetchNicknames(pubkey, loginMethod)) ?? {}
  const merged = { ...remote, ...local } // locale prevale sui conflitti
  useNicknameStore.getState().setNicknames(merged)
  await publishNicknames(pubkey, merged, loginMethod)
}
