// Puntatore al manifest del Drive: evento NIP-78 (kind:30078) addressable con
// d-tag "flectos/drive", replaceable → l'ultimo manifest sostituisce il vecchio.
// Content NIP-44 self-encrypted { sha256 del manifest, server Blossom }. Riusa il
// routing firma/cifratura di nip51Mute. Spec: design interno Fase Drive §2.1.

import { SimplePool, type EventTemplate } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import { signEventAny, encryptSelf, decryptSelf } from '../nostr/nip51Mute'
import type { LoginMethod } from '../../store/authStore'

export const DRIVE_POINTER_KIND = 30078
export const DRIVE_POINTER_D = 'flectos/drive'
const HEX64 = /^[0-9a-f]{64}$/i

export interface DrivePointer {
  sha256: string // hash del blob manifest corrente
  server: string // base URL del server Blossom
}

export function serializeDrivePointer(p: DrivePointer): string {
  return JSON.stringify({ sha256: p.sha256.toLowerCase(), server: p.server })
}

export function parseDrivePointer(json: string): DrivePointer | null {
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
  return { sha256: p.sha256.toLowerCase(), server: p.server }
}

export function buildDrivePointerTemplate(encryptedContent: string, createdAt: number): EventTemplate {
  return { kind: DRIVE_POINTER_KIND, content: encryptedContent, created_at: createdAt, tags: [['d', DRIVE_POINTER_D]] }
}

export async function publishDrivePointer(pubkey: string, pointer: DrivePointer, loginMethod: LoginMethod): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error('Nessun relay configurato.')
  const content = await encryptSelf(serializeDrivePointer(pointer), pubkey, loginMethod)
  const signed = await signEventAny(buildDrivePointerTemplate(content, Math.floor(Date.now() / 1000)), loginMethod)
  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) throw new Error('Nessun relay ha accettato il puntatore del drive.')
  } finally {
    pool.close(relays)
  }
}

export async function fetchDrivePointer(pubkey: string, loginMethod: LoginMethod): Promise<DrivePointer | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null
  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, { kinds: [DRIVE_POINTER_KIND], authors: [pubkey], '#d': [DRIVE_POINTER_D] })
    if (!ev || !ev.content) return null
    if (ev.content.includes('?iv=')) return null // NIP-04 legacy
    return parseDrivePointer(await decryptSelf(ev.content, pubkey, loginMethod))
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}
