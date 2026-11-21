import embedded from './nip05-policy.json'

export type Nip05Tier = '1y' | '5y' | 'lifetime'
export interface Nip05Policy {
  schemaVersion: 1
  version: string
  name: { minLength: number; maxLength: number; pattern: string; reserved: string[] }
  tiers: { id: string; priceSat: number; durationSec: number | null }[]
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/** Refuse unsupported schemas and incomplete catalogs rather than invent prices. */
export function parseNip05Policy(value: unknown): Nip05Policy | null {
  if (!object(value) || value.schemaVersion !== 1 || typeof value.version !== 'string' || !value.version || value.version.length > 80) return null
  const n = value.name
  if (!object(n) || !integer(n.minLength) || !integer(n.maxLength) || n.minLength > n.maxLength || n.maxLength > 128) return null
  if (typeof n.pattern !== 'string' || n.pattern.length > 128 || !n.pattern.startsWith('^') || !n.pattern.endsWith('$')) return null
  try { new RegExp(n.pattern) } catch { return null }
  if (!Array.isArray(n.reserved) || n.reserved.length > 4096 || n.reserved.some(v => typeof v !== 'string' || !/^[a-z0-9_-]{1,128}$/.test(v))) return null
  if (!Array.isArray(value.tiers) || !value.tiers.length || value.tiers.length > 32) return null
  const seen = new Set<string>()
  for (const tier of value.tiers) {
    if (!object(tier) || typeof tier.id !== 'string' || !/^[a-z0-9_]{1,40}$/.test(tier.id) || seen.has(tier.id) || !integer(tier.priceSat)) return null
    if (tier.durationSec !== null && !integer(tier.durationSec)) return null
    seen.add(tier.id)
  }
  if (!value.tiers.some(t => isNip05Tier((t as { id: string }).id))) return null
  return value as unknown as Nip05Policy
}

export function isNip05Tier(id: string): id is Nip05Tier { return id === '1y' || id === '5y' || id === 'lifetime' }
export function selectableNip05Tiers(policy: Nip05Policy) {
  return policy.tiers.filter((tier): tier is typeof tier & { id: Nip05Tier } => isNip05Tier(tier.id))
}
export const NIP05_POLICY: Nip05Policy = (() => {
  const policy = parseNip05Policy(embedded)
  if (!policy || !['1y', '5y', 'lifetime'].every(id => policy.tiers.some(tier => tier.id === id))) {
    throw new Error('Invalid or incomplete embedded NIP-05 policy')
  }
  return policy
})()
