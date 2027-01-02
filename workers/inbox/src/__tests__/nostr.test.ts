import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { getPublicKey } from 'nostr-tools'
import {
  getEventId,
  verifyEvent,
  hasValidEventShape,
  isValidCreatedAt,
  GIFT_WRAP_MAX_PAST_SEC,
  MAX_FUTURE_SEC,
  CALL_SIGNAL_MAX_SKEW_SEC,
  matchFilter,
  matchFilters,
  isReplaceable,
  isAddressable,
  authedPubkey,
  canonicalRelayUrl,
  isAcceptable,
  requiresOwnerAuth,
  CALL_SIGNAL_KIND,
  type NostrEvent,
} from '../nostr'

const P = 'a'.repeat(64)
const sk = generateSecretKey()
const signed = finalizeEvent({ kind: 1, created_at: 1000, tags: [['p', P]], content: 'ciao' }, sk)
const owner = getPublicKey(sk)

describe('verifyEvent', () => {
  it('accetta un evento valido', () => {
    expect(verifyEvent(signed)).toBe(true)
  })
  it('rifiuta id/firma manomessi o struttura errata', () => {
    expect(verifyEvent({ ...signed, content: 'alterato' })).toBe(false) // id non ricalcola
    expect(verifyEvent({ ...signed, sig: '0'.repeat(128) })).toBe(false) // firma non valida
    expect(verifyEvent(null)).toBe(false)
    expect(verifyEvent({ ...signed, tags: [['p', 123]] })).toBe(false) // tag non-stringa
  })
})

describe('getEventId', () => {
  it('deterministico e coerente con nostr-tools', () => {
    expect(getEventId(signed)).toBe(signed.id)
  })
})

describe('matchFilter', () => {
  it('ids/authors/kinds/#p/since/until + filtro vuoto', () => {
    expect(matchFilter({ kinds: [1] }, signed)).toBe(true)
    expect(matchFilter({ kinds: [4] }, signed)).toBe(false)
    expect(matchFilter({ authors: [signed.pubkey] }, signed)).toBe(true)
    expect(matchFilter({ authors: [P] }, signed)).toBe(false)
    expect(matchFilter({ ids: [signed.id] }, signed)).toBe(true)
    expect(matchFilter({ '#p': [P] }, signed)).toBe(true)
    expect(matchFilter({ '#p': ['b'.repeat(64)] }, signed)).toBe(false)
    expect(matchFilter({ since: 2000 }, signed)).toBe(false)
    expect(matchFilter({ until: 500 }, signed)).toBe(false)
    expect(matchFilter({ kinds: [1], since: 1000, until: 1000 }, signed)).toBe(true)
    expect(matchFilter({}, signed)).toBe(true)
  })
  it('matchFilters = OR tra i filtri', () => {
    expect(matchFilters([{ kinds: [4] }, { kinds: [1] }], signed)).toBe(true)
    expect(matchFilters([{ kinds: [4] }, { kinds: [5] }], signed)).toBe(false)
  })
})

describe('authedPubkey (NIP-42)', () => {
  const now = 2_000_000
  const SELF = `wss://inbox.flectos.com/${owner}`
  const mkAuth = (challenge: string, at = now, relay = SELF) =>
    finalizeEvent({ kind: 22242, created_at: at, tags: [['relay', relay], ['challenge', challenge]], content: '' }, sk)

  it('accetta un auth valido (challenge + relay corretti) e ritorna la pubkey', () => {
    expect(authedPubkey(mkAuth('abc'), 'abc', now, SELF)).toBe(owner)
  })
  it('accetta anche se il client firma wss: e il server confronta con https: (stesso relay)', () => {
    // Cloudflare vede la richiesta WS come https://; il client firma wss://.
    expect(authedPubkey(mkAuth('abc'), 'abc', now, `https://inbox.flectos.com/${owner}`)).toBe(owner)
  })
  it('rifiuta challenge errata, kind errato, evento vecchio', () => {
    expect(authedPubkey(mkAuth('abc'), 'xyz', now, SELF)).toBeNull() // challenge diversa
    expect(authedPubkey(mkAuth('abc', now - 5000), 'abc', now, SELF)).toBeNull() // troppo vecchio
    expect(authedPubkey(signed, 'abc', now, SELF)).toBeNull() // kind:1, non 22242
  })
  it('rifiuta se il tag relay punta a un ALTRO relay (credential relaying)', () => {
    expect(authedPubkey(mkAuth('abc', now, 'wss://evil.example/' + owner), 'abc', now, SELF)).toBeNull()
    // relay giusto ma pubkey/path diverso nel path → mismatch
    expect(authedPubkey(mkAuth('abc', now, `wss://inbox.flectos.com/${'b'.repeat(64)}`), 'abc', now, SELF)).toBeNull()
  })
  it('rifiuta se manca il tag relay', () => {
    const noRelay = finalizeEvent({ kind: 22242, created_at: now, tags: [['challenge', 'abc']], content: '' }, sk)
    expect(authedPubkey(noRelay, 'abc', now, SELF)).toBeNull()
  })
})

describe('canonicalRelayUrl', () => {
  it('wss e https sullo stesso host/path coincidono; slash finale ignorato', () => {
    expect(canonicalRelayUrl('wss://Inbox.Flectos.com/abc')).toBe(canonicalRelayUrl('https://inbox.flectos.com/abc/'))
  })
  it('secure e insecure NON coincidono (niente downgrade)', () => {
    expect(canonicalRelayUrl('wss://h/abc')).not.toBe(canonicalRelayUrl('ws://h/abc'))
  })
  it('host o path diversi → canonici diversi; input non valido → null', () => {
    expect(canonicalRelayUrl('wss://h/a')).not.toBe(canonicalRelayUrl('wss://h/b'))
    expect(canonicalRelayUrl('non-un-url')).toBeNull()
  })
})

describe('isAcceptable (policy inbox)', () => {
  const gwFor = (p: string) => finalizeEvent({ kind: 1059, created_at: 1000, tags: [['p', p]], content: 'x' }, generateSecretKey()) as NostrEvent
  it('accetta eventi del titolare e gift wrap a lui indirizzati', () => {
    expect(isAcceptable(signed as NostrEvent, owner)).toBe(true) // firmato dal titolare
    expect(isAcceptable(gwFor(owner), owner)).toBe(true) // kind:1059 #p==owner
  })
  it('rifiuta eventi altrui e gift wrap per altri', () => {
    expect(isAcceptable(signed as NostrEvent, P)).toBe(false) // non è il titolare P
    expect(isAcceptable(gwFor('b'.repeat(64)), owner)).toBe(false) // #p diverso
  })

  // Signaling chiamate (NIP-AC). L'inbox lo accetta con la stessa regola dei
  // gift wrap, ma lo conserva pochi secondi: è l'unico percorso per cui una
  // chiamata può squillare dopo un risveglio da push.
  const callFor = (p: string) =>
    finalizeEvent({ kind: CALL_SIGNAL_KIND, created_at: 1000, tags: [['p', p]], content: 'x' }, generateSecretKey()) as NostrEvent
  it('accetta il signaling chiamate indirizzato al titolare', () => {
    expect(isAcceptable(callFor(owner), owner)).toBe(true)
  })
  it('rifiuta il signaling chiamate destinato ad altri', () => {
    expect(isAcceptable(callFor('b'.repeat(64)), owner)).toBe(false)
  })
  it('non apre la porta agli altri kind ephemeral', () => {
    const altro = finalizeEvent({ kind: 20001, created_at: 1000, tags: [['p', owner]], content: 'x' }, generateSecretKey()) as NostrEvent
    expect(isAcceptable(altro, owner)).toBe(false)
    const authOwner = finalizeEvent({ kind: 22242, created_at: 1000, tags: [['relay', 'wss://inbox.flectos.com/' + owner], ['challenge', 'c']], content: '' }, sk) as NostrEvent
    expect(isAcceptable(authOwner, owner)).toBe(false)
    const nip98Owner = finalizeEvent({ kind: 27235, created_at: 1000, tags: [['u', 'https://flectos.com/api/x'], ['method', 'GET']], content: '' }, sk) as NostrEvent
    expect(isAcceptable(nip98Owner, owner)).toBe(false)
    expect(isAcceptable(callFor(owner), owner)).toBe(true)
  })
  it('richiede AUTH NIP-42 per eventi del titolare ma non per wrap/chiamate altrui [SEC-21]', () => {
    expect(requiresOwnerAuth(signed as NostrEvent, owner, false)).toBe(true)
    expect(requiresOwnerAuth(signed as NostrEvent, owner, true)).toBe(false)
    expect(requiresOwnerAuth(gwFor(owner), owner, false)).toBe(false)
    expect(requiresOwnerAuth(callFor(owner), owner, false)).toBe(false)
  })
})

describe('classi di kind', () => {
  it('replaceable/addressable', () => {
    expect(isReplaceable(0)).toBe(true)
    expect(isReplaceable(3)).toBe(true)
    expect(isReplaceable(10050)).toBe(true)
    expect(isReplaceable(1)).toBe(false)
    expect(isAddressable(30078)).toBe(true)
    expect(isAddressable(10050)).toBe(false)
  })
})

describe('hasValidEventShape / verifyEvent bounds (CF-02)', () => {
  it('rifiuta kind o created_at non interi, negativi o fuori range', () => {
    expect(hasValidEventShape({ ...signed, kind: 1.5 })).toBe(false)
    expect(hasValidEventShape({ ...signed, kind: NaN })).toBe(false)
    expect(hasValidEventShape({ ...signed, kind: -1 })).toBe(false)
    expect(hasValidEventShape({ ...signed, kind: 65536 })).toBe(false)
    expect(hasValidEventShape({ ...signed, created_at: 1000.5 })).toBe(false)
    expect(hasValidEventShape({ ...signed, created_at: -1 })).toBe(false)
    expect(verifyEvent({ ...signed, kind: 1.5 })).toBe(false)
    expect(verifyEvent({ ...signed, created_at: -1 })).toBe(false)
  })
})

describe('isValidCreatedAt (CF-02)', () => {
  const now = 2_000_000
  it('usa finestra passata di 7gg e futuro +600s per kind:1059', () => {
    expect(isValidCreatedAt({ kind: 1059, created_at: now - GIFT_WRAP_MAX_PAST_SEC }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: 1059, created_at: now - GIFT_WRAP_MAX_PAST_SEC - 1 }, now)).toBe(false)
    expect(isValidCreatedAt({ kind: 1059, created_at: now + MAX_FUTURE_SEC }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: 1059, created_at: now + MAX_FUTURE_SEC + 1 }, now)).toBe(false)
  })
  it('usa finestra stretta ±120s per kind:21059', () => {
    expect(isValidCreatedAt({ kind: CALL_SIGNAL_KIND, created_at: now - CALL_SIGNAL_MAX_SKEW_SEC }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: CALL_SIGNAL_KIND, created_at: now - CALL_SIGNAL_MAX_SKEW_SEC - 1 }, now)).toBe(false)
    expect(isValidCreatedAt({ kind: CALL_SIGNAL_KIND, created_at: now + CALL_SIGNAL_MAX_SKEW_SEC }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: CALL_SIGNAL_KIND, created_at: now + CALL_SIGNAL_MAX_SKEW_SEC + 1 }, now)).toBe(false)
  })
  it('consente passato storico ma limita il futuro per gli eventi del titolare', () => {
    expect(isValidCreatedAt({ kind: 10050, created_at: 1000 }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: 10050, created_at: now + MAX_FUTURE_SEC }, now)).toBe(true)
    expect(isValidCreatedAt({ kind: 10050, created_at: now + MAX_FUTURE_SEC + 1 }, now)).toBe(false)
    expect(isValidCreatedAt({ kind: 10050, created_at: -5 }, now)).toBe(false)
  })
})
