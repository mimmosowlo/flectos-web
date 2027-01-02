// SSRF guard per /mirror (BUD-04): il server fetcha un URL fornito dall'utente,
// quindi DEVE rifiutare target interni (loopback, reti private, link-local,
// endpoint metadata cloud). Funzione PURA, testabile.
// Spec: design interno Fase 1 (Blossom server) §4.1 (D4, non negoziabile).
//
// Nota onesta: il WHATWG URL normalizza gli IPv4 offuscati (decimale/hex/ottale)
// in forma puntata per gli schemi http(s), quindi ci basta controllare la forma
// normalizzata. Per gli HOSTNAME DNS non si può prevenire del tutto il rebinding
// da dentro un Worker (non si risolve+pinna); mitigazione: CF edge non raggiunge
// comunque le RFC1918 di reti arbitrarie, e i Worker non hanno un metadata
// endpoint cloud raggiungibile. Blocchiamo comunque i literal pericolosi.

export type SsrfResult = { ok: true } | { ok: false; reason: string }

function parseIpv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  return o.some((n) => n > 255) ? null : o
}

function isPrivateIpv4(o: number[]): boolean {
  const [a, b, c] = o
  if (a === 0) return true // 0.0.0.0/8 ("questo host")
  if (a === 10) return true // 10.0.0.0/8
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local (incl. 169.254.169.254 metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24
  if (a >= 224) return true // multicast 224/4 + riservati 240/4
  return false
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase()
  if (h === '::1' || h === '::') return true // loopback / unspecified

  // IPv4-mapped ::ffff:<...>. Il WHATWG URL normalizza in forma HEX
  // (es. ::ffff:7f00:1), non dotted: ricostruiamo i 32 bit e controlliamo l'IPv4.
  const mapped = /^::ffff:(.+)$/.exec(h)
  if (mapped) {
    const rest = mapped[1]
    const dotted = parseIpv4(rest)
    if (dotted) return isPrivateIpv4(dotted)
    const parts = rest.split(':')
    if (parts.length === 2 && parts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
      const hi = parseInt(parts[0], 16)
      const lo = parseInt(parts[1], 16)
      return isPrivateIpv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255])
    }
    return true // forma mapped ignota → blocca per sicurezza
  }

  // IPv4-compatible (deprecato ma ancora instradato da qualche stack): il WHATWG
  // URL scrive `::127.0.0.1` come `::7f00:1`, quindi si ricostruisce l'IPv4 come
  // per la forma mapped (audit 2026-12-05, W-SEC-2).
  const compat = /^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (compat) {
    const hi = parseInt(compat[1], 16)
    const lo = parseInt(compat[2], 16)
    return isPrivateIpv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255])
  }
  if (h.startsWith('64:ff9b:')) return true // NAT64 64:ff9b::/96 e /48 locale: incapsula un IPv4 qualsiasi
  if (h.startsWith('ff')) return true // multicast ff00::/8
  if (h.startsWith('2001:db8:') || h === '2001:db8::') return true // documentazione
  if (h.startsWith('fc') || h.startsWith('fd')) return true // ULA fc00::/7
  if (/^fe[89ab]/.test(h)) return true // link-local fe80::/10
  return false
}

/** True se l'URL è sicuro da fetchare (nessun target interno). PURA. */
export function checkUrlSsrf(raw: string, opts: { blockSelfDomain?: boolean } = {}): SsrfResult {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, reason: 'bad_scheme' }
  }
  // hostname IPv6 arriva tra parentesi quadre (es. "[::1]"): le rimuoviamo.
  let host = u.hostname.toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  // Punto finale del FQDN: `localhost.` e `metadata.google.internal.` sono gli
  // stessi nomi di quelli senza, ma sfuggivano ai confronti sotto (W-SEC-2).
  host = host.replace(/\.+$/, '')
  if (!host) return { ok: false, reason: 'empty_host' }
  if (host === 'localhost' || host.endsWith('.localhost')) return { ok: false, reason: 'localhost' }
  if (host.endsWith('.local') || host.endsWith('.internal')) return { ok: false, reason: 'internal_tld' }
  if (opts.blockSelfDomain && (host === 'flectos.com' || host.endsWith('.flectos.com'))) {
    return { ok: false, reason: 'self_domain' }
  }

  const v4 = parseIpv4(host)
  if (v4) return isPrivateIpv4(v4) ? { ok: false, reason: 'private_ipv4' } : { ok: true }
  if (host.includes(':')) return isPrivateIpv6(host) ? { ok: false, reason: 'private_ipv6' } : { ok: true }

  return { ok: true } // hostname DNS pubblico
}

/**
 * Come [checkUrlSsrf] ma per un URL di RELAY (`wss://` / `ws://`).
 *
 * Serve perché la guardia sopra accetta solo http(s), mentre relayQuery e
 * relayPublish fanno `fetch()` verso URL di relay presi dal kind:10050 di un
 * utente, cioè input non fidato, sullo stesso identico percorso per cui la
 * guardia era stata scritta, ma senza mai chiamarla. Il traffico è comunque
 * un `fetch` in uscita dal Worker: stessa primitiva, stesso rischio.
 *
 * `ws://` in chiaro viene rifiutato a prescindere: il resto del prodotto non
 * lo usa e un downgrade non deve passare da qui.
 */
export function checkRelayUrlSsrf(raw: string): SsrfResult {
  if (!/^wss:\/\//i.test(raw)) return { ok: false, reason: 'bad_scheme' }
  // ws(s):// -> http(s):// è la stessa riscrittura che fa l'handshake di
  // upgrade, quindi controlliamo esattamente l'URL che verrà fetchato.
  return checkUrlSsrf(raw.replace(/^wss/i, 'https'))
}
