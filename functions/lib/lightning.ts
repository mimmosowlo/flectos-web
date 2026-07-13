// Adapter Lightning per il servizio NIP-05. Provider-agnostico: oggi phoenixd.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §7.3, §11.
//
// Design: la conferma del pagamento NON si fida del webhook. Il webhook è solo
// un trigger; la verità è getIncomingPayment() interrogato su phoenixd con la
// password limited-access (può creare invoice e leggere, NON inviare fondi).

import type { Tier } from './db'

// Prezzi dei tier in sats (anti-spam, non monetizzazione — §2/§12). Posture
// "moderato": 1y accessibile, 5y ~4× (sconto impegno), lifetime ~12× (deterrente
// squatting). Sopra il dust per le fee inbound di phoenixd. Modificabili a piacere.
export const TIER_PRICES_SAT: Record<Tier, number> = {
  '1y': 2500,
  '5y': 10000,
  lifetime: 30000,
}

export function priceForTier(tier: Tier): number {
  return TIER_PRICES_SAT[tier]
}

// externalId che leghiamo all'invoice: namespaced + nome + tier. Il nome è
// [a-z0-9_-], il tier [a-z0-9], quindi lo split su ':' è non ambiguo.
export function buildExternalId(name: string, tier: Tier): string {
  return `flectos:${name}:${tier}`
}

export interface ParsedExternalId {
  name: string
  tier: Tier
}

export function parseExternalId(externalId: string | null | undefined): ParsedExternalId | null {
  if (!externalId) return null
  const parts = externalId.split(':')
  if (parts.length !== 3 || parts[0] !== 'flectos') return null
  const tier = parts[2]
  if (tier !== '1y' && tier !== '5y' && tier !== 'lifetime') return null
  return { name: parts[1], tier }
}

export interface CreatedInvoice {
  paymentHash: string
  bolt11: string
  amountSat: number
}

export interface IncomingPayment {
  isPaid: boolean
  receivedSat: number
  externalId: string | null
  // Epoch in SECONDI del saldo (da phoenixd completedAt). Serve alla zap receipt
  // NIP-57: created_at SHOULD = paid_at, per idempotenza tra webhook ripetuti.
  paidAtSec?: number
  // Preimage del pagamento: tag opzionale della zap receipt (NIP-57).
  preimage?: string
}

export interface LightningProvider {
  createInvoice(args: {
    amountSat: number
    // Descrizione dell'invoice: OPPURE testo in chiaro (`description`, usato dal
    // NIP-05), OPPURE hash SHA-256 esadecimale (`descriptionHash`, richiesto da
    // LNURL-pay/LUD-06 e dagli zap NIP-57). Passarne esattamente uno.
    description?: string
    descriptionHash?: string
    externalId: string
    webhookUrl: string
    expirySeconds: number
  }): Promise<CreatedInvoice>
  getIncomingPayment(paymentHash: string): Promise<IncomingPayment | null>
}

export interface PhoenixdConfig {
  url: string
  password: string
}

/** Ritorna la config phoenixd se presente nell'ambiente, altrimenti null. */
export function phoenixdConfigured(env: {
  PHOENIXD_URL?: string
  PHOENIXD_PASSWORD?: string
}): PhoenixdConfig | null {
  if (!env.PHOENIXD_URL || !env.PHOENIXD_PASSWORD) return null
  return { url: env.PHOENIXD_URL.replace(/\/$/, ''), password: env.PHOENIXD_PASSWORD }
}

// phoenixd: HTTP Basic, username vuoto, password = http-password-limited-access.
function authHeader(password: string): string {
  return 'Basic ' + btoa(':' + password)
}

export function phoenixd(cfg: PhoenixdConfig): LightningProvider {
  return {
    async createInvoice({ amountSat, description, descriptionHash, externalId, webhookUrl, expirySeconds }) {
      const body = new URLSearchParams({
        amountSat: String(amountSat),
        externalId,
        webhookUrl,
        expirySeconds: String(expirySeconds),
      })
      // phoenixd accetta `description` XOR `descriptionHash`. Il secondo serve a
      // LNURL/zap: il wallet verifica che l'h-tag dell'invoice combaci con
      // l'hash dei metadata (o del zap request), quindi il testo NON viaggia.
      if (descriptionHash) {
        body.set('descriptionHash', descriptionHash)
      } else {
        body.set('description', description ?? '')
      }
      const res = await fetch(`${cfg.url}/createinvoice`, {
        method: 'POST',
        headers: {
          Authorization: authHeader(cfg.password),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      })
      if (!res.ok) {
        throw new Error(`phoenixd createinvoice ${res.status}: ${(await res.text()).slice(0, 200)}`)
      }
      const j = (await res.json()) as { paymentHash: string; serialized: string; amountSat: number }
      return { paymentHash: j.paymentHash, bolt11: j.serialized, amountSat: j.amountSat }
    },

    async getIncomingPayment(paymentHash) {
      const res = await fetch(`${cfg.url}/payments/incoming/${encodeURIComponent(paymentHash)}`, {
        headers: { Authorization: authHeader(cfg.password) },
      })
      if (res.status === 404) return null
      if (!res.ok) {
        throw new Error(`phoenixd lookup ${res.status}`)
      }
      const j = (await res.json()) as {
        isPaid?: boolean
        receivedSat?: number
        externalId?: string | null
        completedAt?: number // epoch in MILLISECONDI
        preimage?: string
      }
      return {
        isPaid: Boolean(j.isPaid),
        receivedSat: Number(j.receivedSat ?? 0),
        externalId: j.externalId ?? null,
        paidAtSec:
          typeof j.completedAt === 'number' && j.completedAt > 0
            ? Math.floor(j.completedAt / 1000)
            : undefined,
        preimage: typeof j.preimage === 'string' && j.preimage ? j.preimage : undefined,
      }
    },
  }
}
