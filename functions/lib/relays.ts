// Relay di default Flectos pubblicati nell'attributo "relays" del nostr.json.
// Spec: "Sito web/PROGETTO-NIP05-FLECTOS.md" §3, §7.1.
//
// Tenuti allineati ai DEFAULT_RELAYS del client (src/store/relayStore.ts):
// selezionati per non richiedere AUTH e per buona copertura NIP-17 (kind:1059).
// Quale set esatto pubblicare è un nodo aperto (§12) — questa è la baseline.
export const DEFAULT_FLECTOS_RELAYS: readonly string[] = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://relay.snort.social',
  'wss://relay.0xchat.com',
]

/**
 * Restituisce i relay da pubblicare per una entry: usa quelli salvati
 * (relays_json) se presenti e validi, altrimenti i default Flectos.
 */
export function resolveRelays(relaysJson: string | null | undefined): string[] {
  if (!relaysJson) return [...DEFAULT_FLECTOS_RELAYS]
  try {
    const parsed = JSON.parse(relaysJson)
    if (Array.isArray(parsed) && parsed.every((r) => typeof r === 'string' && r.startsWith('wss://'))) {
      return parsed
    }
  } catch {
    // relays_json corrotto: degrada ai default invece di rompere il lookup.
  }
  return [...DEFAULT_FLECTOS_RELAYS]
}
