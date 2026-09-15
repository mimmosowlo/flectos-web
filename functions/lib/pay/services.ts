// Registry dei servizi a pagamento: unica fonte di verità per tier, prezzi,
// durate e quota. Parametrico su `service` — il rail di pagamento (invoice,
// settle, maintenance, reminder) legge SOLO da qui, non ha valori hardcoded.
// Spec: design interno Fase 0 (payment rail generico) §4.
//
// NIP-05 NON è qui: vive sulla sua tabella `names` con la propria semantica di
// scarsità (pool/reclaim). Qui stanno i servizi pubkey-scoped: blossom, inbox,
// push, calls. Il backup è un consumer dello storage `blossom` (doc §3.2), non
// un servizio a sé.
//
// PREZZI PROVVISORI: da rivedere con calma (numeri interni, non nel repo).

export type Service = 'blossom' | 'inbox' | 'push' | 'calls'

/** Tutti i service id, per iterazioni (es. maintenance per-service). */
export const ALL_SERVICES: readonly Service[] = ['blossom', 'inbox', 'push', 'calls']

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
  // I tier PAGANTI di blossom sono PARAMETRICI (storage per GB × durata, prezzo
  // lineare): id `<gb>gb_<1m|1y>`, gestiti sotto (parseBlossomTier). Qui resta solo
  // il tier `free` fisso.
  blossom: {
    id: 'blossom',
    graceSec: 7 * DAY,
    tiers: {
      // Free SIMBOLICO (#21 anti-Sybil): 5MB, assaggio non abusabile. I messaggi
      // di testo non usano Blossom → si chatta liberamente, è gated solo il media
      // pesante. Chi vuole di più passa al trial (pagamento = barriera anti-Sybil).
      free: { priceSat: 0, durationSec: 30 * DAY, quota: { bytes: 5 * MB, retentionSec: 30 * DAY }, reminderDaysBefore: [] },
      // Trial a pagamento (#21): 300MB / 300 sat / 1 mese. Prezzo coerente col
      // lineare (1000 sat/GB/mese × 0.3GB); non-zero = spezza il Sybil gratuito.
      trial_1m: { priceSat: 300, durationSec: MONTH, quota: { bytes: 300 * MB }, reminderDaysBefore: [7, 1] },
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
  // Chiamate voce/video (NIP-AC): sblocca il TURN di Flectos — fallback quando la
  // connessione diretta fallisce, e modalità "sempre relay" che nasconde l'IP al
  // contatto. Senza, restano i soli STUN: le chiamate continuano a funzionare, ma
  // su meno reti. Quante esattamente NON è misurato — il "~80%" che stava qui non
  // era un dato, ed è stato invalidato dal difetto sulle reti che filtrano il DNS
  // (2026-09-14). Non rimetterlo senza una misura.
  // Grace 0: scaduto = si torna a solo-STUN, nessun dato coinvolto e niente da
  // perdere. Prezzi e margini in STUDIO-prezzi-turn.md.
  calls: {
    id: 'calls',
    graceSec: 0,
    tiers: {
      // reminderDaysBefore vuoto sul giornaliero: un promemoria "scade fra 7
      // giorni" su un tier che dura 24 ore non ha senso.
      '1d': { priceSat: 420,     durationSec: DAY,     reminderDaysBefore: [] },
      '1w': { priceSat: 2_800,   durationSec: 7 * DAY, reminderDaysBefore: [1] },
      '1m': { priceSat: 11_500,  durationSec: MONTH,   reminderDaysBefore: [7, 1] },
      // 10 mesi su 12, come blossom: due mesi gratis sull'impegno annuale.
      '1y': { priceSat: 115_000, durationSec: YEAR,    reminderDaysBefore: [30, 7, 1] },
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
  // Derivato da ALL_SERVICES invece che elencato a mano: la lista cablata qui
  // era già andata fuori sincrono una volta, e il compilatore non se ne accorge.
  return typeof x === 'string' && (ALL_SERVICES as readonly string[]).includes(x)
}

// --- Blossom: storage parametrico, prezzo LINEARE per GB ---------------------
// Il prezzo è proporzionale ai GB (3GB = 1.5× il prezzo di 2GB). L'annuale = 10
// mesi del mensile (2 mesi gratis). PROVVISORI, tarabili.
export const BLOSSOM_SAT_PER_GB_MONTH = 1000
export const BLOSSOM_SAT_PER_GB_YEAR = 10000
export const BLOSSOM_PRESETS_GB: readonly number[] = [1, 2, 5, 10]
export const BLOSSOM_MAX_GB = 1000 // cap anti-abuso su GB personalizzati
export type BlossomPeriod = '1m' | '1y'

interface BlossomTierParsed {
  gb: number
  period: BlossomPeriod
}

// Parsea un tier blossom parametrico `<gb>gb_<1m|1y>` con validazione (intero,
// 1..MAX). Il server RICALCOLA sempre prezzo/quota da qui: il client non può barare.
function parseBlossomTier(tier: string): BlossomTierParsed | null {
  const m = /^(\d{1,4})gb_(1m|1y)$/.exec(tier)
  if (!m) return null
  const gb = Number(m[1])
  if (!Number.isInteger(gb) || gb < 1 || gb > BLOSSOM_MAX_GB) return null
  return { gb, period: m[2] as BlossomPeriod }
}

/** Costruisce l'id tier parametrico (usato anche dal client). */
export function blossomTierId(gb: number, period: BlossomPeriod): string {
  return `${gb}gb_${period}`
}

export function blossomPrice(gb: number, period: BlossomPeriod): number {
  return gb * (period === '1y' ? BLOSSOM_SAT_PER_GB_YEAR : BLOSSOM_SAT_PER_GB_MONTH)
}

function blossomTierDef(p: BlossomTierParsed): TierDef {
  return {
    priceSat: blossomPrice(p.gb, p.period),
    durationSec: p.period === '1y' ? YEAR : MONTH,
    quota: { bytes: p.gb * GB },
    reminderDaysBefore: p.period === '1m' ? [7, 1] : [30, 7, 1],
  }
}

export interface BlossomPricing {
  satPerGbMonth: number
  satPerGbYear: number
  maxGb: number
  presets: number[]
}

/** Tariffe blossom per la UI (calcolo prezzo dei GB personalizzati lato client). */
export function getBlossomPricing(): BlossomPricing {
  return {
    satPerGbMonth: BLOSSOM_SAT_PER_GB_MONTH,
    satPerGbYear: BLOSSOM_SAT_PER_GB_YEAR,
    maxGb: BLOSSOM_MAX_GB,
    presets: [...BLOSSOM_PRESETS_GB],
  }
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
  // Blossom: catalogo generato dai preset GB × (annuale, mensile). I GB
  // personalizzati li calcola il client con getBlossomPricing (prezzo lineare).
  if (service === 'blossom') {
    const out: TierCatalogEntry[] = []
    // Tier FISSI acquistabili (es. trial_1m); 'free' è auto-concesso, non a catalogo.
    for (const [id, t] of Object.entries(SERVICES.blossom.tiers)) {
      if (id === 'free') continue
      out.push({ id, priceSat: t.priceSat, durationSec: t.durationSec, quota: t.quota })
    }
    for (const gb of BLOSSOM_PRESETS_GB) {
      for (const period of ['1y', '1m'] as BlossomPeriod[]) {
        const def = blossomTierDef({ gb, period })
        out.push({ id: blossomTierId(gb, period), priceSat: def.priceSat, durationSec: def.durationSec, quota: def.quota })
      }
    }
    return out
  }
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

/** Definizione di un tier, o null se (service, tier) non esiste. Per blossom i
 *  tier paganti sono parametrici (`<gb>gb_<1m|1y>`): prezzo/quota calcolati. */
export function getTierDef(service: Service, tier: string): TierDef | null {
  if (service === 'blossom') {
    const fixed = SERVICES.blossom.tiers[tier] // 'free'
    if (fixed) return fixed
    const p = parseBlossomTier(tier)
    return p ? blossomTierDef(p) : null
  }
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
