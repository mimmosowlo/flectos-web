import type { Filter } from './nostr'

const DEFAULT_LIMIT = 500
const MAX_LIMIT = 2000
type Binding = string | number

/** Each filter selects its newest matching IDs; only then are the results merged.
 * Keeping JSON tag checks in SQLite avoids parsing unrelated stored payloads in JS.
 * All values, including tag names, are bound parameters.
 */
export function buildInboxQuery(filters: Filter[], now: number): { text: string; bindings: Binding[] } | null {
  const selections: string[] = []
  // One JSON packet keeps both long value arrays and many OR filters within
  // SQLite DO's 100-binding ceiling. Values never become SQL source text.
  const packet: (Binding|Binding[])[] = [now]
  const scalar=(value:Binding)=>{const i=packet.push(value)-1;return `json_extract(?1, '$[${i}]')`}
  const array=(values:Binding[])=>{const i=packet.push(values)-1;return `SELECT value FROM json_each(?1, '$[${i}]')`}
  for (const filter of filters.length ? filters : [{}]) {
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) continue
    const requested = filter.limit ?? DEFAULT_LIMIT
    const limit = typeof requested === 'number' && Number.isFinite(requested)
      ? Math.min(MAX_LIMIT, Math.max(0, Math.trunc(requested))) : 0
    if (!limit) continue
    const predicates = ["(expires_at IS NULL OR expires_at >= json_extract(?1, '$[0]'))"]
    let valid = true
    for (const [key, column, type] of [['ids', 'id', 'string'], ['authors', 'pubkey', 'string'], ['kinds', 'kind', 'number']] as const) {
      const values = filter[key]
      if (values === undefined) continue
      if (!Array.isArray(values) || !values.length || !values.every(value => typeof value === type && (type!=='number' || Number.isFinite(value)))) { valid = false; break }
      predicates.push(`${column} IN (${array(values)})`)
    }
    if (!valid) continue
    for (const [key, comparison] of [['since', '>='], ['until', '<=']] as const) {
      const value = filter[key]
      if (value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value)) { valid = false; break }
      predicates.push(`created_at ${comparison} ${scalar(value)}`)
    }
    if (!valid) continue
    for (const key of Object.keys(filter)) {
      if (!key.startsWith('#')) continue
      const values = filter[key as `#${string}`]
      if (!Array.isArray(values) || !values.length || !values.every(value => typeof value === 'string')) { valid = false; break }
      predicates.push(`EXISTS (SELECT 1 FROM json_each(events.tags) AS tag
        WHERE json_extract(tag.value, '$[0]') = ${scalar(key.slice(1))} AND json_extract(tag.value, '$[1]') IN (${array(values)}))`)
    }
    if (!valid) continue
    selections.push(`id IN (SELECT id FROM events WHERE ${predicates.join(' AND ')} ORDER BY created_at DESC, id ASC LIMIT ${scalar(limit)})`)
  }
  if (!selections.length) return null
  // The relay's existing 2000-event response ceiling also bounds multi-filter REQs.
  return { text: `SELECT raw FROM events WHERE ${selections.join(' OR ')} ORDER BY created_at DESC, id ASC LIMIT ${MAX_LIMIT}`, bindings: [JSON.stringify(packet)] }
}
