// Adapter Lightning per il servizio NIP-05. Provider-agnostico: oggi phoenixd.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §7.3, §11.
//
// Design: la conferma del pagamento NON si fida del webhook. Il webhook è solo
// un trigger; la verità è getIncomingPayment() interrogato su phoenixd con la
// password limited-access (può creare invoice e leggere, NON inviare fondi).

import type { Tier } from './db'
import { NIP05_POLICY } from '../../shared/nip05Policy'

// Prezzi dei tier in sats (anti-spam, non monetizzazione, §2/§12). Posture
// "moderato": 1y accessibile, 5y ~4× (sconto impegno), lifetime ~12× (deterrente
// squatting). Sopra il dust per le fee inbound di phoenixd. Modificabili a piacere.
export const TIER_PRICES_SAT: Record<Tier, number> = Object.fromEntries(
  NIP05_POLICY.tiers.map(tier => [tier.id, tier.priceSat]),
) as Record<Tier, number>

export function priceForTier(tier: Tier): number {
  return TIER_PRICES_SAT[tier]
}

// La costruzione/parse dell'externalId vive ora in functions/lib/pay/externalId.ts
// (formato uniforme flectos:<service>:...). Qui l'adapter resta "dumb" sul formato:
// espone solo createInvoice/getIncomingPayment. Il pricing NIP-05 (sotto) resta
// perché è specifico dei suoi tier e non passa dal registry pay/services.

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
  getIncomingPayment(paymentHash: string, signal?: AbortSignal): Promise<IncomingPayment | null>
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
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) {
        throw new Error(`phoenixd createinvoice ${res.status}: ${(await res.text()).slice(0, 200)}`)
      }
      const j = (await res.json()) as { paymentHash: string; serialized: string; amountSat: number }
      return { paymentHash: j.paymentHash, bolt11: j.serialized, amountSat: j.amountSat }
    },

    async getIncomingPayment(paymentHash, signal) {
      const res = await fetch(`${cfg.url}/payments/incoming/${encodeURIComponent(paymentHash)}`, {
        headers: { Authorization: authHeader(cfg.password) },
        signal: signal ?? AbortSignal.timeout(10_000),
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
