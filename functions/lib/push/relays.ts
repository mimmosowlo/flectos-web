import { checkRelayUrlSsrf } from '../blossom/ssrf'

export const MAX_PUSH_RELAYS = 8

/** Solo relay scelti esplicitamente dall'utente, mai un fallback di scoperta. */
export function parsePushRelays(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_PUSH_RELAYS) return null
  const out: string[] = []
  for (const relay of value) {
    if (typeof relay !== 'string' || relay.length > 2048 || !checkRelayUrlSsrf(relay).ok) return null
    const url = new URL(relay)
    if (url.username || url.password || url.hash) return null
    if (!out.includes(relay)) out.push(relay)
  }
  return out
}
