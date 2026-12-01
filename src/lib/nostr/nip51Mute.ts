// Mute list NIP-51 (kind:10000), sync cross-device CIFRATO della block list.
//
// Privacy (postura stretta): i pubkey bloccati NON vanno mai nei tag pubblici
// dell'evento, rivelerebbero al mondo chi blocchi. Vengono messi in un array di
// tag `[["p", <hex>], ...]` stringificato e cifrato NIP-44 con la PROPRIA chiave
// (self-encrypt: shared key da own pub+priv), nel campo `content`. I tag pubblici
// restano vuoti. Solo il titolare può leggere la lista. Vedi NIP-51.
//
// È replaceable (kind 10000): l'ultimo evento per created_at è la sorgente di
// verità. Ogni block/unblock ripubblica l'intera lista; il pull adotta la lista
// remota (last-write-wins), così anche gli sblocchi si propagano.
//
// Feature opt-in (settingsStore.syncBlocks, default OFF): chi non vuole nemmeno
// una lista cifrata sui relay tiene il sync spento e il block resta locale.
//
// Interop: scriviamo/leggiamo SOLO NIP-44. Una mute list scritta in NIP-04 da un
// altro client (rilevabile dall'`?iv=` nel ciphertext) viene ignorata in lettura
// invece di far fallire il pull, la chiave privata vive nel worker che espone
// solo NIP-44, e NIP-04 è AEAD rotto che non vogliamo reintrodurre.

import { type EventTemplate, type Event } from 'nostr-tools'
import { SimplePool } from './pool'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useBlockStore } from '../../store/blockStore'
import { useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

const MUTE_KIND = 10000

// Firma un EventTemplate instradando per metodo di login (come profilePublish).
// Esportati e riusati da nip51Contacts (stesso schema self-encrypt NIP-44).
export async function signEventAny(tmpl: EventTemplate, loginMethod: LoginMethod): Promise<Event> {
  if (loginMethod === 'nip46') return (await getFreshNip46Signer()).signEvent(tmpl)
  if (loginMethod === 'nip07') return getSigner('nip07').signEvent(tmpl)
  return getCryptoWorker().signEvent(tmpl)
}

// NIP-44 self-encrypt/decrypt: il "peer" è la propria pubkey.
export async function encryptSelf(plaintext: string, ownPubkey: string, loginMethod: LoginMethod): Promise<string> {
  if (loginMethod === 'nip46') return (await getFreshNip46Signer()).nip44.encrypt(ownPubkey, plaintext)
  if (loginMethod === 'nip07') return getSigner('nip07').nip44.encrypt(ownPubkey, plaintext)
  return getCryptoWorker().nip44Encrypt(plaintext, ownPubkey)
}

export async function decryptSelf(ciphertext: string, ownPubkey: string, loginMethod: LoginMethod): Promise<string> {
  if (loginMethod === 'nip46') return (await getFreshNip46Signer()).nip44.decrypt(ownPubkey, ciphertext)
  if (loginMethod === 'nip07') return getSigner('nip07').nip44.decrypt(ownPubkey, ciphertext)
  return getCryptoWorker().nip44Decrypt(ciphertext, ownPubkey)
}

/**
 * Pubblica la mute list (kind:10000) con i pubkey bloccati cifrati nel content.
 * Tag pubblici vuoti. Basta che un relay accetti.
 */
export async function publishMuteList(
  pubkey: string,
  blocked: string[],
  loginMethod: LoginMethod
): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error(t('errors.noRelay'))

  const privateTags = blocked.map((p) => ['p', p])
  const content = await encryptSelf(JSON.stringify(privateTags), pubkey, loginMethod)

  const tmpl: EventTemplate = {
    kind: MUTE_KIND,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags: [], // niente tag pubblici: non riveliamo chi blocchiamo
  }
  const signed = await signEventAny(tmpl, loginMethod)

  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) {
      throw new Error(t('errors.noRelayAccepted.mute'))
    }
  } finally {
    pool.close(relays)
  }
}

/**
 * Fetcha l'ultima mute list (kind:10000) del titolare e ne estrae i pubkey
 * bloccati dal content cifrato. Ritorna:
 *  - string[]  la lista (anche vuota) se l'evento esiste ed è decifrabile;
 *  - null      se non esiste alcuna mute list, o non è decifrabile (NIP-04 /
 *              errore): il chiamante NON deve sovrascrivere lo stato locale.
 */
export async function fetchMuteList(
  pubkey: string,
  loginMethod: LoginMethod
): Promise<string[] | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null

  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, { kinds: [MUTE_KIND], authors: [pubkey] })
    if (!ev) return null
    // Anti-rollback (fix F4): il kind:10000 è replaceable, un relay può
    // ri-servire una VECCHIA versione firmata (es. con un blocco già annullato).
    // Si adotta solo se strettamente più nuova dell'ultima applicata (persistito).
    const syncKey = `${pubkey}:${MUTE_KIND}`
    const sync = useReplaceableSyncStore.getState()
    if (!sync.shouldApply(syncKey, ev.created_at)) return null
    if (!ev.content) {
      sync.markApplied(syncKey, ev.created_at)
      return [] // mute list esistente ma senza item privati
    }

    // NIP-04 legacy: non lo decifriamo (worker solo NIP-44). Ignora, non fallire.
    if (ev.content.includes('?iv=')) {
      console.debug('[nip51] mute list in NIP-04 legacy, ignorata (solo NIP-44)')
      return null
    }

    const plaintext = await decryptSelf(ev.content, pubkey, loginMethod)
    const tags = JSON.parse(plaintext)
    if (!Array.isArray(tags)) return null
    const blocked = tags
      .filter((t) => Array.isArray(t) && t[0] === 'p' && typeof t[1] === 'string' && /^[0-9a-f]{64}$/.test(t[1]))
      .map((t) => t[1] as string)
    sync.markApplied(syncKey, ev.created_at)
    return Array.from(new Set(blocked))
  } catch (e) {
    console.debug('[nip51] fetch/decrypt mute list fallito:', e)
    return null
  } finally {
    pool.close(relays)
  }
}

/**
 * Ripubblica la block list locale come mute list remota. No-op se il sync è OFF.
 * Fire-and-forget: gli errori vengono loggati ma non propagati (un fallimento di
 * pubblicazione non deve rompere l'azione di block/unblock, già applicata in locale).
 */
export function pushMuteList(pubkey: string, loginMethod: LoginMethod): void {
  if (!useSettingsStore.getState().syncBlocks) return
  const blocked = useBlockStore.getState().listBlocked(pubkey)
  publishMuteList(pubkey, blocked, loginMethod).catch((e) =>
    console.debug('[nip51] push mute list fallito:', e)
  )
}

/**
 * Transizione all'ATTIVAZIONE del sync: unisce la lista locale con quella remota
 * (UNION) e ripubblica il risultato. Necessario perché un push secco da un device
 * con lista locale vuota azzererebbe la lista remota di un altro dispositivo, e al
 * login successivo quel device perderebbe tutti i blocchi. L'union non perde nulla.
 * Aggiorna anche lo stato locale col risultato. Fire-and-forget lato chiamante.
 */
export async function mergeAndPublishMuteList(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  const local = useBlockStore.getState().listBlocked(pubkey)
  const remote = await fetchMuteList(pubkey, loginMethod)
  const union = Array.from(new Set([...local, ...(remote ?? [])]))
  useBlockStore.getState().setBlocked(pubkey, union)
  await publishMuteList(pubkey, union, loginMethod)
}

/**
 * Adotta la mute list remota come sorgente di verità (last-write-wins). No-op se
 * il sync è OFF o se non c'è una lista remota decifrabile (per non perdere i
 * blocchi locali). Chiamato al login/avvio.
 */
export async function pullMuteList(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  if (!useSettingsStore.getState().syncBlocks) return
  const remote = await fetchMuteList(pubkey, loginMethod)
  if (remote === null) return
  useBlockStore.getState().setBlocked(pubkey, remote)
}
