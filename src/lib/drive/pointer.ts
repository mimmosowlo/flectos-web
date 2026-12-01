// Puntatore al manifest del Drive: evento NIP-78 (kind:30078) addressable con
// d-tag "flectos/drive", replaceable → l'ultimo manifest sostituisce il vecchio.
// Content NIP-44 self-encrypted { sha256 del manifest, server Blossom }. Riusa il
// routing firma/cifratura di nip51Mute. Spec: design interno Fase Drive §2.1.

import { type EventTemplate } from 'nostr-tools'
import { SimplePool } from '../nostr/pool'
import { useRelayStore } from '../../store/relayStore'
import { signEventAny, encryptSelf, decryptSelf } from '../nostr/nip51Mute'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

export const DRIVE_POINTER_KIND = 30078
export const DRIVE_POINTER_D = 'flectos/drive'
const HEX64 = /^[0-9a-f]{64}$/i

/** Riferimento a un blob manifest (corrente o precedente). */
export interface ManifestRef {
  sha256: string
  server: string
}

export interface DrivePointer {
  sha256: string // hash del blob manifest corrente
  server: string // base URL del server Blossom
  // Manifest IMMEDIATAMENTE precedente: rete di sicurezza per il rollback autonomo
  // se il corrente risulta illeggibile/corrotto (vedi loadManifest). Opzionale:
  // i puntatori legacy non ce l'hanno → il rollback semplicemente non scatta.
  prev?: ManifestRef
}

export function serializeDrivePointer(p: DrivePointer): string {
  const o: Record<string, unknown> = { sha256: p.sha256.toLowerCase(), server: p.server }
  if (p.prev) o.prev = { sha256: p.prev.sha256.toLowerCase(), server: p.prev.server }
  return JSON.stringify(o)
}

function parseRef(x: unknown): ManifestRef | null {
  if (!x || typeof x !== 'object') return null
  const r = x as Record<string, unknown>
  if (typeof r.sha256 !== 'string' || !HEX64.test(r.sha256)) return null
  if (typeof r.server !== 'string' || !r.server) return null
  return { sha256: r.sha256.toLowerCase(), server: r.server }
}

export function parseDrivePointer(json: string): DrivePointer | null {
  let o: unknown
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  const base = parseRef(o)
  if (!base) return null
  const prev = parseRef((o as Record<string, unknown>).prev)
  return prev ? { ...base, prev } : base
}

export function buildDrivePointerTemplate(encryptedContent: string, createdAt: number): EventTemplate {
  return { kind: DRIVE_POINTER_KIND, content: encryptedContent, created_at: createdAt, tags: [['d', DRIVE_POINTER_D]] }
}

export async function publishDrivePointer(pubkey: string, pointer: DrivePointer, loginMethod: LoginMethod): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error(t('errors.noRelay'))
  const content = await encryptSelf(serializeDrivePointer(pointer), pubkey, loginMethod)
  const signed = await signEventAny(buildDrivePointerTemplate(content, Math.floor(Date.now() / 1000)), loginMethod)
  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) throw new Error(t('errors.noRelayAccepted.drivePointer'))
  } finally {
    pool.close(relays)
  }
}

// Esito del fetch del puntatore. Distinguere 'absent' da 'unreadable' è CRITICO
// (L4 anti-clobber): 'absent' = Drive mai creato → si può partire da vuoto;
// 'unreadable' = puntatore c'è ma non si decifra/parsa → NON trattare come vuoto,
// altrimenti un upload successivo sovrascriverebbe il puntatore reale (perdita dati).
export type PointerFetch =
  | { status: 'ok'; pointer: DrivePointer }
  | { status: 'absent' } // nessun evento puntatore sui relay
  | { status: 'unreadable' } // evento presente ma content non decifrabile/parsabile
  | { status: 'offline' } // nessun relay / relay non raggiungibili

export async function fetchDrivePointerEx(pubkey: string, loginMethod: LoginMethod): Promise<PointerFetch> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return { status: 'offline' }
  const pool = new SimplePool()
  let ev
  try {
    ev = await pool.get(relays, { kinds: [DRIVE_POINTER_KIND], authors: [pubkey], '#d': [DRIVE_POINTER_D] })
  } catch {
    return { status: 'offline' }
  } finally {
    pool.close(relays)
  }
  if (!ev || !ev.content) return { status: 'absent' }
  if (ev.content.includes('?iv=')) return { status: 'unreadable' } // NIP-04 legacy
  try {
    const p = parseDrivePointer(await decryptSelf(ev.content, pubkey, loginMethod))
    return p ? { status: 'ok', pointer: p } : { status: 'unreadable' }
  } catch {
    return { status: 'unreadable' } // decifratura fallita: puntatore presente ma non nostro/rotto
  }
}

/** Compat: puntatore o null (usato da recovery/reset che non distinguono il motivo). */
export async function fetchDrivePointer(pubkey: string, loginMethod: LoginMethod): Promise<DrivePointer | null> {
  const r = await fetchDrivePointerEx(pubkey, loginMethod)
  return r.status === 'ok' ? r.pointer : null
}
