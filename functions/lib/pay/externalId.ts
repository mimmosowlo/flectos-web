// externalId che leghiamo all'invoice phoenixd: identifica in modo non ambiguo
// COSA sta pagando l'utente, così `settle` sa dove applicare l'effetto senza
// stato lato client. Formato uniforme con `service` come discriminante.
// Spec: design interno Fase 0 (payment rail generico) §3.
//
// PRIVACY: per i servizi pubkey-scoped l'externalId contiene la pubkey in chiaro.
// phoenixd è il nostro nodo, ma è un binding pubkey↔servizio↔tempo: resta
// server-internal, mai in log esposti né in un provider LN terzo (doc §10).

import type { Tier } from '../db'
import { isService, type Service } from './services'

// Tier NIP-05 accettati nell'externalId (la validazione fine sta in names/lifecycle).
const NIP05_TIERS: ReadonlySet<string> = new Set<Tier>(['1y', '5y', 'lifetime'])
const HEX64 = /^[0-9a-f]{64}$/i

export type ParsedExternalId =
  | { service: 'nip05'; name: string; tier: Tier }
  | { service: Service; pubkey: string; tier: string }

// Spec passata a buildExternalId: discriminata su `service`. 'nip05' è disgiunto
// dai service pubkey-scoped, quindi l'union è type-safe senza overlap.
export type ExternalIdSpec =
  | { service: 'nip05'; name: string; tier: Tier }
  | { service: Service; pubkey: string; tier: string }

/**
 * Costruisce l'externalId. Genera SEMPRE il formato nuovo a 4 parti:
 *   nip05   -> flectos:nip05:<name>:<tier>
 *   service -> flectos:<service>:<pubkey>:<tier>
 * Il 4° campo dei service è l'id del tier del registry (es. base_1m): settle lo
 * usa per verificare il prezzo e calcolare paid_until. Il legacy a 3 parti non si
 * costruisce più (lo si legge soltanto, in parse).
 */
export function buildExternalId(spec: ExternalIdSpec): string {
  if (spec.service === 'nip05') {
    return `flectos:nip05:${spec.name}:${spec.tier}`
  }
  return `flectos:${spec.service}:${spec.pubkey}:${spec.tier}`
}

/**
 * Parsea un externalId in ingresso. Dispatch su LUNGHEZZA, poi su parts[1].
 * split(':') è non ambiguo: nessun campo contiene ':' (name [a-z0-9_-], pubkey
 * hex64, tier/period [a-z0-9]). Ritorna null su qualsiasi formato non valido.
 *
 * - 3 parti `flectos:<name>:<tier>`  -> LEGACY nip05 (invoice in volo, ≤15 min).
 * - 4 parti `flectos:nip05:<name>:<tier>`       -> nip05.
 * - 4 parti `flectos:<service>:<pubkey>:<tier>` -> service pubkey-scoped.
 *
 * La lunghezza disambigua anche un eventuale nome NIP-05 uguale a un service
 * (es. "inbox"): il legacy è 3 parti, il nuovo 4 → nessuna collisione.
 */
export function parseExternalId(externalId: string | null | undefined): ParsedExternalId | null {
  if (!externalId) return null
  const parts = externalId.split(':')
  if (parts[0] !== 'flectos') return null

  // Legacy NIP-05 a 3 parti: flectos:<name>:<tier>
  if (parts.length === 3) {
    return parseNip05(parts[1], parts[2])
  }

  if (parts.length === 4) {
    const disc = parts[1]
    if (disc === 'nip05') {
      return parseNip05(parts[2], parts[3])
    }
    if (isService(disc)) {
      if (!HEX64.test(parts[2])) return null
      const tier = parts[3]
      if (!tier) return null
      return { service: disc, pubkey: parts[2].toLowerCase(), tier }
    }
    return null
  }

  return null
}

function parseNip05(name: string, tier: string): ParsedExternalId | null {
  if (!name || !NIP05_TIERS.has(tier)) return null
  return { service: 'nip05', name, tier: tier as Tier }
}
