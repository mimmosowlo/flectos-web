import type { Event, EventTemplate } from 'nostr-tools'

/** Maximum number of Blossom servers kept from a BUD-03 (kind:10063) event. */
export const MAX_BLOSSOM_SERVERS = 6

const HEX64_RE = /^[0-9a-f]{64}$/i

const FORBIDDEN_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
]

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return false
  const octets = m.slice(1).map((x) => Number(x))
  if (octets.some((n) => n < 0 || n > 255)) return true
  const [b0, b1, b2] = octets
  if (b0 === 0) return true                              // 0.0.0.0/8
  if (b0 === 10) return true                             // 10.0.0.0/8 (RFC1918)
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true   // 100.64.0.0/10 (CGNAT)
  if (b0 === 127) return true                            // 127.0.0.0/8 (loopback)
  if (b0 === 169 && b1 === 254) return true              // 169.254.0.0/16 (link-local)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true    // 172.16.0.0/12 (RFC1918)
  if (b0 === 192 && b1 === 0 && b2 === 0) return true    // 192.0.0.0/24 (IETF)
  if (b0 === 192 && b1 === 0 && b2 === 2) return true    // 192.0.2.0/24 (TEST-NET-1)
  if (b0 === 192 && b1 === 168) return true              // 192.168.0.0/16 (RFC1918)
  if (b0 === 198 && (b1 === 18 || b1 === 19)) return true // 198.18.0.0/15 (benchmark)
  if (b0 === 198 && b1 === 51 && b2 === 100) return true // 198.51.100.0/24 (TEST-NET-2)
  if (b0 === 203 && b1 === 0 && b2 === 113) return true  // 203.0.113.0/24 (TEST-NET-3)
  if (b0 >= 224) return true                             // multicast + reserved
  return false
}

function isPrivateIpv6(unbracketed: string): boolean {
  const lower = unbracketed.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice('::ffff:'.length)
    // URL parser may normalize ::ffff:127.0.0.1 to ::ffff:7f00:1
    if (tail.includes('.')) return isPrivateIpv4(tail)
    const parts = tail.split(':')
    if (parts.length === 2 && /^[0-9a-f]{1,4}$/.test(parts[0]) && /^[0-9a-f]{1,4}$/.test(parts[1])) {
      const hi = parseInt(parts[0], 16)
      const lo = parseInt(parts[1], 16)
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
      return isPrivateIpv4(ipv4)
    }
    return true
  }
  const firstGroup = lower.split(':')[0]
  if (firstGroup && /^[0-9a-f]{1,4}$/.test(firstGroup)) {
    const g0 = parseInt(firstGroup, 16)
    // fc00::/7 (ULA)
    if ((g0 & 0xfe00) === 0xfc00) return true
    // fe80::/10 (link-local)
    if ((g0 & 0xffc0) === 0xfe80) return true
    // ff00::/8 (multicast)
    if ((g0 & 0xff00) === 0xff00) return true
  }
  return false
}

function isIpLiteral(unbracketed: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(unbracketed)) return true
  if (unbracketed.includes(':')) return true
  return false
}

/**
 * Validates and normalizes a Blossom server base URL.
 * Requires `https:`, rejects credentials, query strings, and fragments.
 * When `allowPrivate` is false (default), blocks localhost, local suffixes,
 * and private/loopback/link-local/CGNAT/ULA/multicast IP literals.
 */
export function normalizeBlossomServerUrl(
  raw: string,
  opts?: { allowPrivate?: boolean },
): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (parsed.search || parsed.hash) return null
  const host = parsed.hostname.trim().replace(/\.+$/, '').toLowerCase()
  if (!host) return null
  if (!opts?.allowPrivate) {
    if (host === 'localhost' || FORBIDDEN_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
      return null
    }
    const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
    if (isIpLiteral(unbracketed)) {
      if (unbracketed.includes(':')) {
        if (isPrivateIpv6(unbracketed)) return null
      } else if (isPrivateIpv4(unbracketed)) {
        return null
      }
    }
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return `https://${parsed.host.toLowerCase()}${cleanPath}`
}

/** True if `raw` is a valid, public-routable HTTPS URL without userinfo/query/hash. */
export function isSafePublicHttpsUrl(raw: string): boolean {
  return normalizeBlossomServerUrl(raw, { allowPrivate: false }) !== null
}

/** Parses a BUD-03 (kind:10063) event into a deduplicated list of safe public HTTPS server URLs. */
export function parseBlossomServerListEvent(event: Event): string[] {
  if (!event || event.kind !== 10063 || !Array.isArray(event.tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'server' || typeof tag[1] !== 'string') continue
    const normalized = normalizeBlossomServerUrl(tag[1], { allowPrivate: false })
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
    if (out.length >= MAX_BLOSSOM_SERVERS) break
  }
  return out
}

/** Builds a BUD-03 (kind:10063) unsigned event template from server URLs. */
export function buildBlossomServerListTemplate(servers: string[]): EventTemplate {
  const tags: string[][] = []
  const seen = new Set<string>()
  for (const s of servers) {
    const normalized = normalizeBlossomServerUrl(s, { allowPrivate: false })
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    tags.push(['server', normalized])
    if (tags.length >= MAX_BLOSSOM_SERVERS) break
  }
  return {
    kind: 10063,
    content: '',
    created_at: Math.floor(Date.now() / 1000),
    tags,
  }
}

/**
 * Constructs candidate fallback blob URLs (`<server>/<sha256>`) for a blob
 * when the primary URL fails. Strictly requires a valid 64-hex SHA-256 hash so
 * fetched mirrors are always integrity-checked against the message's `x` tag.
 */
export function buildFallbackBlobUrls(
  primaryUrl: string,
  expectedHash: string,
  candidateServers: string[],
): string[] {
  const cleanHash = expectedHash.trim().toLowerCase()
  if (!HEX64_RE.test(cleanHash)) return []
  const primaryNorm = primaryUrl.trim()
  const out: string[] = []
  const seen = new Set<string>([primaryNorm])
  for (const srv of candidateServers) {
    const normalized = normalizeBlossomServerUrl(srv, { allowPrivate: false })
    if (!normalized) continue
    const candidate = `${normalized}/${cleanHash}`
    if (seen.has(candidate)) continue
    seen.add(candidate)
    out.push(candidate)
  }
  return out
}
