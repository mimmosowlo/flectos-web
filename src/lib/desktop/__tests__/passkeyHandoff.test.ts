import { describe, it, expect } from 'vitest'
import {
  HANDOFF_PREFIX,
  b64UrlDecode,
  b64UrlEncode,
  computeSasCode,
  decodeDesktopPubRaw,
  encodeHandoffToken,
  isValidSessionId,
} from '../passkeyHandoff'

describe('desktop passkey handoff helpers', () => {
  it('encodes and decodes base64url bytes symmetrically', () => {
    const sample = new Uint8Array([0, 1, 254, 255, 62, 63, 128])
    const encoded = b64UrlEncode(sample)
    expect(encoded).not.toMatch(/[+/=]/)
    expect(b64UrlDecode(encoded)).toEqual(sample)
  })

  it('validates session ids and uncompressed P-256 public keys', () => {
    expect(isValidSessionId('a'.repeat(32))).toBe(true)
    expect(isValidSessionId('short')).toBe(false)

    const validPub = new Uint8Array(65)
    validPub[0] = 0x04
    expect(decodeDesktopPubRaw(b64UrlEncode(validPub))).toEqual(validPub)

    const wrongPrefix = new Uint8Array(65)
    wrongPrefix[0] = 0x02
    expect(decodeDesktopPubRaw(b64UrlEncode(wrongPrefix))).toBeNull()
    expect(decodeDesktopPubRaw(b64UrlEncode(new Uint8Array(32)))).toBeNull()
  })

  it('produces deterministic 6-digit formatted SAS codes', async () => {
    const pub = new Uint8Array(65)
    pub[0] = 0x04
    const sid = '0123456789abcdef0123456789abcdef'
    const c1 = await computeSasCode(pub, sid)
    const c2 = await computeSasCode(pub, sid.toUpperCase())
    expect(c1).toMatch(/^\d{3} \d{3}$/)
    expect(c1).toBe(c2)
  })

  it('encodes prefixed handoff tokens', () => {
    const token = encodeHandoffToken({
      s: 'a'.repeat(32),
      p: 'b'.repeat(64),
      m: 'generated',
      e: 'ZW1wdHk',
      i: 'aXY',
      c: 'Y3Q',
    })
    expect(token.startsWith(HANDOFF_PREFIX)).toBe(true)
    const parsed = JSON.parse(new TextDecoder().decode(b64UrlDecode(token.slice(HANDOFF_PREFIX.length))))
    expect(parsed.v).toBe(1)
    expect(parsed.m).toBe('generated')
  })
})
