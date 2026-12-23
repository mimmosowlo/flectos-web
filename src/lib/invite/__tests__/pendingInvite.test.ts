import { describe, it, expect } from 'vitest'
import { nip19 } from 'nostr-tools'
import { buildInviteUrl, parseInviteNpub } from '../pendingInvite'

const PK = 'a'.repeat(64)

describe('pendingInvite helpers', () => {
  it('builds and parses canonical /c/<npub> invite links', () => {
    const url = buildInviteUrl(PK)
    const npub = nip19.npubEncode(PK)
    expect(url).toBe(`https://flectos.com/c/${npub}`)
    expect(parseInviteNpub(npub)).toBe(PK)
    expect(parseInviteNpub(`nostr:${npub}`)).toBe(PK)
  })

  it('rejects invalid or non-npub inputs', () => {
    expect(parseInviteNpub('')).toBeNull()
    expect(parseInviteNpub('not-a-key')).toBeNull()
    expect(parseInviteNpub(PK)).toBeNull()
  })
})
