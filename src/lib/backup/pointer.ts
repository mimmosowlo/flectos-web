// Puntatore di backup: evento NIP-78 (kind:30078) addressable con d-tag
// "flectos/backup", replaceable per (pubkey, d), quindi l'ultimo backup
// sostituisce il vecchio. Il content è NIP-44 self-encrypted (nasconde ai relay
// "questo utente ha un backup di X byte al tempo T"). Riusa il routing di firma/
// cifratura di nip51Mute. Spec: design interno Fase 2 (backup & sync) §3.
// Rif: NIP-78 https://nips.nostr.com/78

import { SimplePool, type EventTemplate } from 'nostr-tools'
import { useRelayStore, DEFAULT_RELAYS } from '../../store/relayStore'
import { inboxRelayUrl, hasActiveInbox, publishEventToInbox } from '../nostr/inbox'
import { signEventAny, encryptSelf, decryptSelf } from '../nostr/nip51Mute'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

export const BACKUP_POINTER_KIND = 30078
export const BACKUP_POINTER_D = 'flectos/backup'

const HEX64 = /^[0-9a-f]{64}$/i

export interface BackupPointer {
  sha256: string // hash del blob di backup su Blossom (hex64)
  server: string // base URL del server Blossom dove vive il blob
  size: number // byte del blob cifrato
  createdAt: number // epoch sec dello snapshot
  dbVersion: number // versione schema Dexie
  // Versione del FORMATO dello snapshot (canonico v2). Assente nei puntatori v1
  // → default 1. Serve al restore per rifiutare in anticipo un formato più nuovo.
  formatVersion: number
}

/** Serializza il puntatore per il content (PURO). */
export function serializePointer(p: BackupPointer): string {
  return JSON.stringify({
    sha256: p.sha256.toLowerCase(),
    server: p.server,
    size: p.size,
    createdAt: p.createdAt,
    dbVersion: p.dbVersion,
    formatVersion: p.formatVersion,
  })
}

/** Parsea+valida il content del puntatore. null se malformato. PURO. */
export function parsePointer(json: string): BackupPointer | null {
  let o: unknown
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const p = o as Record<string, unknown>
  if (typeof p.sha256 !== 'string' || !HEX64.test(p.sha256)) return null
  if (typeof p.server !== 'string' || !p.server) return null
  if (typeof p.size !== 'number' || !Number.isFinite(p.size)) return null
  if (typeof p.createdAt !== 'number' || !Number.isFinite(p.createdAt)) return null
  if (typeof p.dbVersion !== 'number' || !Number.isFinite(p.dbVersion)) return null
  // Opzionale: i puntatori v1 (web e Android pre-canonicali) non lo avevano.
  const formatVersion = typeof p.formatVersion === 'number' && Number.isFinite(p.formatVersion) ? p.formatVersion : 1
  return { sha256: p.sha256.toLowerCase(), server: p.server, size: p.size, createdAt: p.createdAt, dbVersion: p.dbVersion, formatVersion }
}

/** Template dell'evento puntatore (content già cifrato). PURO. */
export function buildPointerTemplate(encryptedContent: string, createdAt: number): EventTemplate {
  return {
    kind: BACKUP_POINTER_KIND,
    content: encryptedContent,
    created_at: createdAt,
    tags: [['d', BACKUP_POINTER_D]], // d-tag pubblico: richiesto dall'addressable
  }
}

// Relay per il puntatore di backup: relay dell'utente + un ANCORA canonica
// (DEFAULT_RELAYS) + inbox personale. L'ancora canonica e' identica su web e
// Android e viene inclusa SEMPRE, anche se l'utente ha personalizzato/ridotto la
// propria lista: cosi' due client con relay non identici condividono comunque un
// set su cui il puntatore (kind:30078 addressable, content NIP-44) viene
// pubblicato e riletto → interop garantita a prescindere dalla configurazione.
// Il puntatore e' cifrato: sui relay trapela solo "questo pubkey ha un backup",
// gia' vero sui relay dell'utente.
function getBackupRelays(pubkey: string): string[] {
  const user = useRelayStore.getState().relays
  const inbox = inboxRelayUrl(pubkey)
  return [...new Set([...DEFAULT_RELAYS, ...user, ...(inbox ? [inbox] : [])])]
}

function getPublicBackupRelays(pubkey: string): string[] {
  const user = useRelayStore.getState().relays
  const inbox = inboxRelayUrl(pubkey).toLowerCase()
  return [...new Set([...DEFAULT_RELAYS, ...user])].filter(
    (u) => !inbox || u.toLowerCase() !== inbox,
  )
}

/** Pubblica il puntatore (content self-encrypted) sui relay pubblici e, via NIP-42 AUTH, sull'inbox. */
export async function publishBackupPointer(pubkey: string, pointer: BackupPointer, loginMethod: LoginMethod): Promise<void> {
  const publicRelays = getPublicBackupRelays(pubkey)
  const inboxActive = hasActiveInbox(pubkey)
  if (publicRelays.length === 0 && !inboxActive) throw new Error(t('errors.noRelay'))

  const content = await encryptSelf(serializePointer(pointer), pubkey, loginMethod)
  const signed = await signEventAny(buildPointerTemplate(content, Math.floor(Date.now() / 1000)), loginMethod)

  const publishPublic = async (): Promise<boolean> => {
    if (publicRelays.length === 0) return false
    const pool = new SimplePool()
    try {
      const results = await Promise.allSettled(pool.publish(publicRelays, signed))
      return results.some((r) => r.status === 'fulfilled')
    } finally {
      pool.close(publicRelays)
    }
  }
  const [poolAccepted, inboxAccepted] = await Promise.all([
    publishPublic(),
    inboxActive
      ? publishEventToInbox(pubkey, loginMethod, signed)
      : Promise.resolve(false),
  ])
  if (!poolAccepted && !inboxAccepted) {
    throw new Error(t('errors.noRelayAccepted.backupPointer'))
  }
}

/**
 * Fetcha l'ultimo puntatore di backup dell'utente e ne decifra il content.
 * null se non esiste, non è decifrabile (NIP-04 legacy/altra chiave) o malformato:
 * il chiamante NON deve procedere a un restore senza puntatore valido.
 */
export async function fetchBackupPointer(pubkey: string, loginMethod: LoginMethod): Promise<BackupPointer | null> {
  const relays = getBackupRelays(pubkey)
  if (relays.length === 0) return null

  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, { kinds: [BACKUP_POINTER_KIND], authors: [pubkey], '#d': [BACKUP_POINTER_D] })
    if (!ev || !ev.content) return null
    if (ev.content.includes('?iv=')) return null // NIP-04 legacy: non decifrabile qui
    const plaintext = await decryptSelf(ev.content, pubkey, loginMethod)
    return parsePointer(plaintext)
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}
