// Client degli endpoint entitlement (Fase 0) per la UI di acquisto tier Blossom.
// Rispecchia il pattern di nip05Register: firma NIP-98 (kind:27235) instradata per
// metodo di login, POST del body firmato. I prezzi vengono dal catalogo pubblico
// /api/entitlement/tiers (nessun prezzo hardcoded lato client).

import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createNip98AuthEvent, createNip98AuthEventNip07 } from './nip96'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'

export interface TierCatalogEntry {
  id: string
  priceSat: number
  durationSec: number | null
  quota?: { bytes?: number; retentionSec?: number }
}

// Tariffe per lo storage blossom parametrico (prezzo lineare per GB). Il client
// calcola il prezzo di qualsiasi taglio: price = GB × (annuale ? satPerGbYear : satPerGbMonth).
export interface BlossomPricing {
  satPerGbMonth: number
  satPerGbYear: number
  maxGb: number
  presets: number[]
}

export interface EntitlementPayment {
  provider: string
  bolt11?: string
  amount_sat?: number
  payment_hash?: string
}

export interface ReserveEntitlementResult {
  service: string
  tier: string
  status: 'pending' | 'active'
  paid_until?: number
  reserved_until?: number
  payment?: EntitlementPayment
}

export interface EntitlementStatus {
  service: string
  active: boolean
  tier: string | null
  paid_until: number | null
  in_grace: boolean
  row_status: string
  reserved_until: number | null
}

interface ApiError {
  error?: string
  message?: string
}

// Instrada la firma NIP-98 per metodo di login (come nip05Register).
async function buildAuthEvent(url: string, method: string, payloadHash: string, loginMethod: LoginMethod): Promise<object> {
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, method, await getFreshNip46Signer(), payloadHash)
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, method, getSigner('nip07'), payloadHash)
  return createNip98AuthEvent(url, method, payloadHash)
}

/**
 * POST firmato NIP-98. Esportato perché lo riusa anche accountClient: la firma
 * è legata all'''hash del body, quindi il body va serializzato UNA volta sola e
 * quella logica non va duplicata.
 */
export async function signedPost<T>(path: string, bodyObj: unknown, loginMethod: LoginMethod): Promise<T> {
  const url = `${location.origin}${path}`
  // Il body firmato DEVE essere identico a quello inviato: serializza una volta.
  const body = JSON.stringify(bodyObj)
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))
  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, loginMethod)

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}` },
    body,
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiError | null
    const e = new Error(err?.message || `Errore ${res.status}`)
    ;(e as Error & { status?: number }).status = res.status
    throw e
  }
  return (await res.json()) as T
}

/** Catalogo pubblico di un servizio: tier + (per blossom) tariffe per-GB. */
export async function fetchCatalog(service: string): Promise<{ tiers: TierCatalogEntry[]; pricing: BlossomPricing | null }> {
  const res = await fetch(`${location.origin}/api/entitlement/tiers?service=${encodeURIComponent(service)}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`tiers ${res.status}`)
  const data = (await res.json()) as { tiers?: TierCatalogEntry[]; pricing?: BlossomPricing }
  return { tiers: data.tiers ?? [], pricing: data.pricing ?? null }
}

/** Riserva un tier a pagamento: crea l'invoice (o attiva subito se free). */
export async function reserveEntitlement(params: {
  service: string
  tier: string
  loginMethod: LoginMethod
}): Promise<ReserveEntitlementResult> {
  return signedPost<ReserveEntitlementResult>(
    '/api/entitlement/reserve',
    { service: params.service, tier: params.tier },
    params.loginMethod,
  )
}

/**
 * Rinnova/estende un entitlement attivo o in grace — anche cambiando tier
 * (upgrade free->pagante). Usato quando reserve dà 409 already_active.
 */
export async function renewEntitlement(params: {
  service: string
  tier: string
  loginMethod: LoginMethod
}): Promise<ReserveEntitlementResult> {
  return signedPost<ReserveEntitlementResult>(
    '/api/entitlement/renew',
    { service: params.service, tier: params.tier },
    params.loginMethod,
  )
}

export interface StorageUsage {
  usedBytes: number
  quotaBytes: number
  tier: string
}

/** Uso storage blossom della pubkey firmante (byte usati, quota, tier). */
export async function fetchStorageUsage(loginMethod: LoginMethod): Promise<StorageUsage> {
  return signedPost<StorageUsage>('/api/blossom/usage', {}, loginMethod)
}

/** Stato dell'entitlement della pubkey firmante (per il polling post-pagamento). */
export async function getEntitlementStatus(params: {
  service: string
  loginMethod: LoginMethod
}): Promise<EntitlementStatus> {
  return signedPost<EntitlementStatus>('/api/entitlement/status', { service: params.service }, params.loginMethod)
}
