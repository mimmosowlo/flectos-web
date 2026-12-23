// Relay di default Flectos pubblicati nell'attributo "relays" del nostr.json.
// Spec: "Sito web/PROGETTO-NIP05-FLECTOS.md" §3, §7.1.
//
// Tenuti allineati ai DEFAULT_RELAYS del client (src/store/relayStore.ts):
// selezionati per non richiedere AUTH e per buona copertura NIP-17 (kind:1059).
// Quale set esatto pubblicare è un nodo aperto (§12), questa è la baseline.
//
// 2026-11-21: tolti `relay.snort.social` (503, gia' ritirato dal client il
// 2026-08-27) e `relay.0xchat.com` (NXDOMAIN); aggiunto `nostr.mom`. Questa
// lista finisce nel nostr.json, cioe' dice ad ALTRI dove scrivere all'utente:
// un relay morto qui fa perdere messaggi in arrivo, non solo in uscita.
export const DEFAULT_FLECTOS_RELAYS: readonly string[] = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://nostr.mom',
]

/**
 * Relay ritirati -> sostituto ('' = da togliere senza sostituto).
 * Allineata ai DEPRECATED/REPLACED del client (src/store/relayStore.ts).
 */
const RETIRED_RELAYS: ReadonlyMap<string, string> = new Map([
  ['wss://relay.0xchat.com', 'wss://nostr.mom'],
  ['wss://relay.snort.social', ''],
  ['wss://nostr.wine', ''],
  ['wss://nostr.bans', ''],
  ['wss://relay.nostr.band', ''],
])

/**
 * Restituisce i relay da pubblicare per una entry: usa quelli salvati
 * (relays_json) se presenti e validi, altrimenti i default Flectos.
 */
export function resolveRelays(relaysJson: string | null | undefined): string[] {
  if (!relaysJson) return [...DEFAULT_FLECTOS_RELAYS]
  try {
    const parsed = JSON.parse(relaysJson)
    if (Array.isArray(parsed) && parsed.every((r) => typeof r === 'string' && r.startsWith('wss://'))) {
      // Le liste salvate alla registrazione possono contenere relay morti nel
      // frattempo: si correggono qui, all'uscita, invece di riscrivere D1.
      const live = [...new Set(parsed.map((r) => RETIRED_RELAYS.get(r) ?? r).filter((r) => r !== ''))]
      return live.length > 0 ? live : [...DEFAULT_FLECTOS_RELAYS]
    }
  } catch {
    // relays_json corrotto: degrada ai default invece di rompere il lookup.
  }
  return [...DEFAULT_FLECTOS_RELAYS]
}
