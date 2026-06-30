import { getEventHash } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { encrypt, decrypt } from 'nostr-tools/nip44'
import { createSingleGiftWrapWorker, createSingleGiftWrapNip07 } from './nip17'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin } from './remoteSigner'

export type LoginMethod = 'generated' | 'nsec' | 'nip07' | 'nip46'

// ── Tipo A: piccoli gruppi (NIP-17 multi-recipient) ───────────────────────────

/**
 * Crea N gift wrap — uno per ogni membro in memberPubkeys (incluso il mittente).
 * Il rumor kind:14 ha tag ["g", groupId] + ["p", pubkey] per ogni membro.
 * Usa gli helper di singolo gift wrap di nip17.ts — nessun nuovo primitivo.
 */
export async function createGroupGiftWraps(
  content: string,
  groupId: string,
  memberPubkeys: string[],    // tutti i membri incluso il mittente
  senderPubkey: string,
  loginMethod: LoginMethod,
  replyToId?: string
): Promise<{ wraps: Event[]; rumorId: string }> {
  const tags: string[][] = [
    ['g', groupId],
    ...memberPubkeys.map(pk => ['p', pk])
  ]
  if (replyToId) tags.push(['e', replyToId, '', 'reply'])

  const rumorBase = {
    kind: 14,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    pubkey: senderPubkey
  }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const rumorJson = JSON.stringify(rumor)

  const createWrap = isRemoteLogin(loginMethod)
    ? (rj: string, pk: string) => createSingleGiftWrapNip07(rj, pk, getSigner(loginMethod))
    : createSingleGiftWrapWorker

  const wraps = await Promise.all(memberPubkeys.map(pk => createWrap(rumorJson, pk)))

  return { wraps, rumorId: rumor.id }
}

// ── Tipo B: gruppi grandi (chiave simmetrica NIP-44) ─────────────────────────

/** Genera una group key a 32 byte. */
export function generateGroupKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
}

function _hexToConvKey(groupKeyHex: string): Uint8Array {
  // La group key viene passata direttamente come conversation key NIP-44,
  // bypassando lo step ECDH (design scelto: group key = shared conversation key).
  return new Uint8Array(groupKeyHex.match(/.{2}/g)!.map(h => parseInt(h, 16)))
}

export function encryptGroupMessage(content: string, groupKeyHex: string): string {
  return encrypt(content, _hexToConvKey(groupKeyHex))
}

export function decryptGroupMessage(ciphertext: string, groupKeyHex: string): string {
  return decrypt(ciphertext, _hexToConvKey(groupKeyHex))
}

/**
 * Costruisce un evento kind:1060 non firmato (EventTemplate).
 * La firma avviene in groupService.ts tramite Worker o NIP-07.
 */
export function buildGroupEventTemplate(
  content: string,
  groupId: string,
  groupKeyHex: string,
  keyVersion?: number
): EventTemplate {
  const tags: string[][] = [['g', groupId]]
  // Tag versione di chiave: permette al destinatario di scegliere subito la
  // chiave giusta dopo una rotazione, invece di provarle tutte a tentativi.
  if (keyVersion != null) tags.push(['v', String(keyVersion)])
  return {
    kind: 1060,
    content: encryptGroupMessage(content, groupKeyHex),
    created_at: Math.floor(Date.now() / 1000),
    tags
  }
}

/** Cifra il content con la group key, firma l'evento kind:1060 tramite Worker o NIP-07. */
export async function buildAndPublishGroupEvent(
  content: string,
  groupId: string,
  groupKeyHex: string,
  loginMethod: LoginMethod,
  keyVersion?: number
): Promise<Event> {
  const template = buildGroupEventTemplate(content, groupId, groupKeyHex, keyVersion)
  if (isRemoteLogin(loginMethod)) {
    return getSigner(loginMethod).signEvent(template)
  }
  return getCryptoWorker().signEvent(template)
}

// ── Decifra un evento kind:1060 in arrivo ────────────────────────────────────

export function decryptGroupEvent(event: Event, groupKeyHex: string): string {
  return decryptGroupMessage(event.content, groupKeyHex)
}

// ── Firma generica — usata da groupService per kind:39100/39101 ───────────────

export async function signEventTemplate(
  template: EventTemplate,
  loginMethod: LoginMethod
): Promise<Event> {
  if (isRemoteLogin(loginMethod)) {
    return getSigner(loginMethod).signEvent(template)
  }
  return getCryptoWorker().signEvent(template)
}
