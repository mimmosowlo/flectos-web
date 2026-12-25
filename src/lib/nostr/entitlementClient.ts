// Client degli endpoint entitlement (Fase 0) per la UI di acquisto tier Blossom.
// Rispecchia il pattern di nip05Register: firma NIP-98 (kind:27235) instradata per
// metodo di login, POST del body firmato. I prezzi vengono dal catalogo pubblico
// /api/entitlement/tiers (nessun prezzo hardcoded lato client).

import { signedPost } from './signedHttp'
import { backendFetch, getBackendOrigin } from '../desktop/bridge'
import type { LoginMethod } from '../../store/authStore'
export { signedPost } from './signedHttp'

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
  status: 'pending' | 'active' | 'grace'
  paid_until?: number
  would_paid_until?: number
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

/** Catalogo pubblico di un servizio: tier + (per blossom) tariffe per-GB. */
export async function fetchCatalog(service: string, signal?: AbortSignal): Promise<{ tiers: TierCatalogEntry[]; pricing: BlossomPricing | null }> {
  const res = await backendFetch(`${getBackendOrigin()}/api/entitlement/tiers?service=${encodeURIComponent(service)}`, {
    headers: { Accept: 'application/json' },
    ...(signal ? { signal } : {}),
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
  signal?: AbortSignal
}): Promise<ReserveEntitlementResult> {
  return signedPost<ReserveEntitlementResult>(
    '/api/entitlement/reserve',
    { service: params.service, tier: params.tier },
    params.loginMethod,
    params.signal,
  )
}

/**
 * Rinnova/estende un entitlement attivo o in grace, anche cambiando tier
 * (upgrade free->pagante). Usato quando reserve dà 409 already_active.
 */
export async function renewEntitlement(params: {
  service: string
  tier: string
  loginMethod: LoginMethod
  signal?: AbortSignal
}): Promise<ReserveEntitlementResult> {
  return signedPost<ReserveEntitlementResult>(
    '/api/entitlement/renew',
    { service: params.service, tier: params.tier },
    params.loginMethod,
    params.signal,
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
  signal?: AbortSignal
}): Promise<EntitlementStatus> {
  return signedPost<EntitlementStatus>('/api/entitlement/status', { service: params.service }, params.loginMethod, params.signal)
}
