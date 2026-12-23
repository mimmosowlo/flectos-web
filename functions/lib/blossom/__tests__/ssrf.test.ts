// La SSRF guard è l'unico muro tra "fetcha un URL utente" e la rete interna: un
// buco qui = lettura di metadata cloud / servizi interni. Copre loopback, reti
// private, link-local (metadata), IPv6, offuscamento IPv4 e schemi non http(s).
import { describe, it, expect } from 'vitest'
import { checkUrlSsrf, checkRelayUrlSsrf } from '../ssrf'

const blocked = (u: string) => expect(checkUrlSsrf(u).ok).toBe(false)
const allowed = (u: string) => expect(checkUrlSsrf(u).ok).toBe(true)

describe('checkUrlSsrf, consentiti', () => {
  it('host pubblici http/https', () => {
    allowed('https://blossom.band/abc')
    allowed('http://example.com/x')
    allowed('https://cdn.example.org:8443/blob')
  })
  it('IP pubblici', () => {
    allowed('http://8.8.8.8/')
    allowed('http://172.32.0.1/') // fuori dal /12 privato
  })
})

describe('checkUrlSsrf, bloccati: loopback e reti private', () => {
  it('localhost e loopback', () => {
    blocked('http://localhost/')
    blocked('http://foo.localhost/')
    blocked('http://127.0.0.1/')
    blocked('http://127.99.1.2/')
  })
  it('reti private RFC1918', () => {
    blocked('http://10.0.0.5/')
    blocked('http://192.168.1.1/')
    blocked('http://172.16.0.1/')
    blocked('http://172.31.255.255/')
  })
  it('0.0.0.0 e CGNAT', () => {
    blocked('http://0.0.0.0/')
    blocked('http://100.64.0.1/')
  })
})

describe('checkUrlSsrf, bloccati: link-local / metadata cloud', () => {
  it('169.254.169.254 (AWS/GCP metadata) e link-local', () => {
    blocked('http://169.254.169.254/latest/meta-data/')
    blocked('http://169.254.0.1/')
  })
})

describe('checkUrlSsrf, bloccati: IPv6 interni', () => {
  it('loopback / ULA / link-local / mapped', () => {
    blocked('http://[::1]/')
    blocked('http://[fd00::1]/')
    blocked('http://[fe80::1]/')
    blocked('http://[::ffff:127.0.0.1]/')
    blocked('http://[::ffff:169.254.169.254]/')
  })
})

describe('checkUrlSsrf, bloccati: offuscamento e schemi', () => {
  it('IPv4 in forma decimale/hex viene normalizzato e bloccato', () => {
    // WHATWG URL normalizza 2130706433 -> 127.0.0.1 e 0x7f000001 -> 127.0.0.1
    blocked('http://2130706433/')
    blocked('http://0x7f000001/')
  })
  it('schemi non http(s)', () => {
    blocked('file:///etc/passwd')
    blocked('ftp://example.com/x')
    blocked('gopher://127.0.0.1/')
  })
  it('URL invalido', () => {
    expect(checkUrlSsrf('not a url')).toMatchObject({ ok: false, reason: 'invalid_url' })
  })
})

// F-61: la guardia esisteva ma era cablata solo in mirror.ts. relayQuery e
// relayPublish fetchano URL presi dal kind:10050 di un utente, stessa
// primitiva, stesso rischio, e non la chiamavano.
describe('checkRelayUrlSsrf', () => {
  it('accetta un relay pubblico', () => {
    expect(checkRelayUrlSsrf('wss://relay.damus.io').ok).toBe(true)
    expect(checkRelayUrlSsrf('wss://nos.lol/').ok).toBe(true)
  })

  it('blocca loopback e reti private', () => {
    expect(checkRelayUrlSsrf('wss://127.0.0.1').ok).toBe(false)
    expect(checkRelayUrlSsrf('wss://localhost:7777').ok).toBe(false)
    expect(checkRelayUrlSsrf('wss://10.0.0.5').ok).toBe(false)
    expect(checkRelayUrlSsrf('wss://192.168.1.1').ok).toBe(false)
    expect(checkRelayUrlSsrf('wss://[::1]').ok).toBe(false)
  })

  it('blocca il link-local, metadata cloud incluso', () => {
    expect(checkRelayUrlSsrf('wss://169.254.169.254').ok).toBe(false)
  })

  it('rifiuta ws:// in chiaro e ogni altro schema', () => {
    expect(checkRelayUrlSsrf('ws://relay.damus.io').ok).toBe(false)
    expect(checkRelayUrlSsrf('https://relay.damus.io').ok).toBe(false)
    expect(checkRelayUrlSsrf('file:///etc/passwd').ok).toBe(false)
    expect(checkRelayUrlSsrf('non-un-url').ok).toBe(false)
  })
})

// Audit 2026-12-05, W-SEC-2: forme che sfuggivano alla guardia.
describe('checkUrlSsrf, bloccati: varianti sfuggite', () => {
  it('nomi con il punto finale del FQDN', () => {
    blocked('http://localhost./')
    blocked('http://foo.localhost./')
    blocked('http://metadata.google.internal./')
    blocked('http://printer.local./')
  })
  it('IPv4-compatible, NAT64, multicast e documentazione IPv6', () => {
    blocked('http://[::127.0.0.1]/')
    blocked('http://[::7f00:1]/')
    blocked('http://[::a9fe:a9fe]/') // 169.254.169.254
    blocked('http://[64:ff9b::7f00:1]/')
    blocked('http://[64:ff9b::808:808]/')
    blocked('http://[ff02::1]/')
    blocked('http://[2001:db8::1]/')
  })
  it('un IPv6 pubblico resta consentito', () => {
    allowed('http://[2606:4700:4700::1111]/')
  })
})
