// Registry dei servizi a pagamento: unica fonte di verità per tier, prezzi,
// durate e quota. Parametrico su `service` — il rail di pagamento (invoice,
// settle, maintenance, reminder) legge SOLO da qui, non ha valori hardcoded.
// Spec: design interno Fase 0 (payment rail generico) §4.
//
// NIP-05 NON è qui: vive sulla sua tabella `names` con la propria semantica di
// scarsità (pool/reclaim). Qui stanno i servizi pubkey-scoped: blossom, inbox,
// push. Il backup è un consumer dello storage `blossom` (doc §3.2), non un
// servizio a sé.
//
// PREZZI PROVVISORI: da rivedere con calma (numeri interni, non nel repo).

export type Service = 'blossom' | 'inbox' | 'push'

/** Tutti i service id, per iterazioni (es. maintenance per-service). */
export const ALL_SERVICES: readonly Service[] = ['blossom', 'inbox', 'push']

// Scadenza "a vita": 2100-01-01 UTC. Sentinel alto invece di NULL così il gating
// resta un semplice confronto `paid_until >= now` (doc §10, D5).
export const LIFETIME_SENTINEL = 4102444800

const DAY = 24 * 60 * 60
const YEAR = 365 * DAY
const MONTH = 30 * DAY
const MB = 1024 * 1024
const GB = 1024 * MB

export interface TierDef {
  /** Prezzo in sats per il periodo. 0 = tier gratuito. */
  priceSat: number
  /** Durata del periodo in secondi. null => lifetime (paid_until = LIFETIME_SENTINEL). */
  durationSec: number | null
  /** Quota/retention del servizio storage (blossom, backup incluso). */
  quota?: { bytes?: number; retentionSec?: number }
  /**
   * Soglie reminder di scadenza (giorni prima), specifiche di QUESTO periodo:
   * un tier mensile non può usare 30/7/1 (30 partirebbe subito). Vuoto = nessun
   * reminder (tier free o lifetime). Spec §5, nota [Backend].
   */
  reminderDaysBefore: number[]
}

export interface ServiceDef {
  id: Service
  /** Grace period dopo la scadenza, in secondi (doc §10, D3). 0 = niente grace. */
  graceSec: number
  tiers: Record<string, TierDef>
}

const SERVICES: Record<Service, ServiceDef> = {
  // Storage E2EE content-addressed. Grace 7gg: tempo di rinnovare senza perdere
  // l'accesso ai blob (e al backup, che ci vive dentro).
  blossom: {
    id: 'blossom',
    graceSec: 7 * DAY,
    tiers: {
      free:     { priceSat: 0,     durationSec: 30 * DAY, quota: { bytes: 20 * MB,  retentionSec: 30 * DAY }, reminderDaysBefore: [] },
      base:     { priceSat: 5000,  durationSec: YEAR,     quota: { bytes: 2 * GB },  reminderDaysBefore: [30, 7, 1] },
      plus:     { priceSat: 15000, durationSec: YEAR,     quota: { bytes: 10 * GB }, reminderDaysBefore: [30, 7, 1] },
      lifetime: { priceSat: 50000, durationSec: null,     quota: { bytes: 10 * GB }, reminderDaysBefore: [] },
    },
  },
  // Inbox relay con retention SLA. Grace 0: scaduto = smetti di ricevere, nessun
  // dato da proteggere (i gift wrap restano cifrati altrove).
  inbox: {
    id: 'inbox',
    graceSec: 0,
    tiers: {
      base_1m: { priceSat: 1500,  durationSec: MONTH, quota: { retentionSec: 90 * DAY }, reminderDaysBefore: [7, 1] },
      base_1y: { priceSat: 10000, durationSec: YEAR,  quota: { retentionSec: 90 * DAY }, reminderDaysBefore: [30, 7, 1] },
      // "finché non letto" con cap a 1 anno (policy onesta, doc §10). La
      // retention effettiva la applica il relay; qui è il cap massimo.
      plus_1y: { priceSat: 25000, durationSec: YEAR,  quota: { retentionSec: YEAR },     reminderDaysBefore: [30, 7, 1] },
    },
  },
  // Push gateway. Grace 0. Il tier `standalone` è per chi vuole SOLO il push; il
  // bundle-gratis (0 sats con qualsiasi entitlement pagante) è gestito a parte,
  // non è un tier acquistabile.
  push: {
    id: 'push',
    graceSec: 0,
    tiers: {
      standalone: { priceSat: 3000, durationSec: YEAR, reminderDaysBefore: [30, 7, 1] },
    },
  },
}

/** True se `x` è un service id valido (type guard). */
export function isService(x: unknown): x is Service {
  return x === 'blossom' || x === 'inbox' || x === 'push'
}

export interface TierCatalogEntry {
  id: string
  priceSat: number
  durationSec: number | null
  quota?: TierDef['quota']
}

/**
 * Catalogo pubblico dei tier di un servizio (prezzi/durate/quota), per la UI di
 * acquisto. Esclude i campi interni (soglie reminder). Fonte unica: il registry.
 */
export function listTiers(service: Service): TierCatalogEntry[] {
  return Object.entries(SERVICES[service].tiers).map(([id, t]) => ({
    id,
    priceSat: t.priceSat,
    durationSec: t.durationSec,
    quota: t.quota,
  }))
}

/** Definizione di un servizio (il tipo `Service` garantisce che esista). */
export function getService(service: Service): ServiceDef {
  return SERVICES[service]
}

/** Definizione di un tier, o null se (service, tier) non esiste. */
export function getTierDef(service: Service, tier: string): TierDef | null {
  return SERVICES[service]?.tiers[tier] ?? null
}

/** Prezzo in sats del tier, o null se sconosciuto. */
export function priceForTier(service: Service, tier: string): number | null {
  return getTierDef(service, tier)?.priceSat ?? null
}

/**
 * Scadenza (`paid_until`) prodotta dal pagamento di (service, tier) a partire da
 * `fromSec`. Lifetime => LIFETIME_SENTINEL. null se il tier è sconosciuto.
 * Usata da reserve/settle generici (rimpiazza `tierToExpiry` di NIP-05).
 */
export function tierToPaidUntil(service: Service, tier: string, fromSec: number): number | null {
  const def = getTierDef(service, tier)
  if (!def) return null
  return def.durationSec === null ? LIFETIME_SENTINEL : fromSec + def.durationSec
}
