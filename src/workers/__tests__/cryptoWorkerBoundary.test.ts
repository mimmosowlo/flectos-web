import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getPublicKey } from 'nostr-tools'
import { getConversationKey, decrypt } from 'nostr-tools/nip44'
import { bytesToHex } from '@noble/hashes/utils.js'
import { derivePasskeyKey, wrapWithPasskey, unwrapWithPasskey } from '../../lib/crypto/passkeyKey'
import { deriveDbKeyAes } from '../../lib/crypto/dbKey'

interface Reply { id: string; type: string; result?: unknown; error?: string }
let surface: { onmessage: ((event: MessageEvent) => Promise<void>) | null; postMessage: (message: Reply) => void }
let replies: Reply[], sequence: number
const OWN = new Uint8Array(32).fill(1), OTHER = new Uint8Array(32).fill(2)
const OWN_PUBKEY = getPublicKey(OWN), OTHER_PUBKEY = getPublicKey(OTHER)
const PRF = new Uint8Array(32).fill(3).buffer

async function command(type: string, payload: Record<string, unknown> = {}): Promise<Reply> {
  const id = String(++sequence)
  await surface.onmessage!({ data: structuredClone({ id, type, ...payload }) } as MessageEvent)
  return replies.find(reply => reply.id === id)!
}
async function legacyBlob(secret = OTHER) {
  const wrapped = await wrapWithPasskey(await derivePasskeyKey(PRF), secret)
  return { prfOutput: PRF, iv: wrapped.iv, ct: new Uint8Array(wrapped.ct), expectedPubkey: getPublicKey(secret), migrate: true }
}
function gate() {
  let release!: () => void, entered!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const reached = new Promise<void>(resolve => { entered = resolve })
  return { release, entered, waiting, reached }
}
beforeEach(async () => {
  vi.resetModules(); replies = []; sequence = 0
  surface = { onmessage: null, postMessage(message) { replies.push(structuredClone(message)) } }
  vi.stubGlobal('self', surface)
  // Real message handler and real cryptography; only the Worker transport is
  // replaced. structuredClone models both sides of the message boundary.
  await import('../cryptoWorker')
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('R01 real cryptoWorker capability boundary', () => {
  it.each(['WRAP_PRIVKEY_PRF', 'WRAP_PRIVKEY', 'DERIVE_DB_KEY_HEX'])('rejects removed generic secret-export capability %s', async type => {
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const reply = await command(type, { prfOutput: PRF, selfPubkey: OTHER_PUBKEY })
    expect(reply.type).toBe('ERROR')
    expect(reply.result).toBeUndefined()
    expect((await command('GET_PUBKEY')).result).toBe(OWN_PUBKEY)
  })

  it('returns a working AES key that remains non-extractable after structured cloning', async () => {
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const reply = await command('DERIVE_DB_KEY')
    expect(reply.type).toBe('DERIVE_DB_KEY')
    const key = reply.result as CryptoKey
    expect(key.type).toBe('secret'); expect(key.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow()
    const iv = new Uint8Array(12).fill(4), text = new TextEncoder().encode('drive manifest')
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
    expect(new TextDecoder().decode(plain)).toBe('drive manifest')
  })

  it('escrow targets only self and contains exactly the derived DB key', async () => {
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const rejected = await command('DB_KEY_ESCROW_CT', { selfPubkey: OTHER_PUBKEY })
    expect(rejected.type).toBe('ERROR'); expect(rejected.error).toContain('CRYPTO_KEY_MISMATCH')
    const allowed = await command('DB_KEY_ESCROW_CT', { selfPubkey: OWN_PUBKEY })
    expect(allowed.type).toBe('DB_KEY_ESCROW_CT')
    const plain = decrypt(allowed.result as string, getConversationKey(OWN, OWN_PUBKEY))
    const expected = await crypto.subtle.exportKey('raw', await deriveDbKeyAes(OWN, true))
    expect(plain).toBe(bytesToHex(new Uint8Array(expected)))
    expect(() => decrypt(allowed.result as string, getConversationKey(OTHER, OWN_PUBKEY))).toThrow()
  })

  it('legacy migration wraps only the just-decrypted key, never the key already held', async () => {
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const reply = await command('UNWRAP_PRIVKEY_PRF', await legacyBlob(OTHER))
    expect(reply.type).toBe('UNWRAP_PRIVKEY_PRF')
    const result = reply.result as { pubkey: string; rewrapped: { kdfSalt: Uint8Array; iv: ArrayBuffer; ct: ArrayBuffer } }
    expect(result.pubkey).toBe(OTHER_PUBKEY)
    const wrapped = result.rewrapped
    const key = await derivePasskeyKey(PRF, undefined, Uint8Array.from(wrapped.kdfSalt))
    const plain = await unwrapWithPasskey(key, new Uint8Array(wrapped.iv), new Uint8Array(wrapped.ct))
    expect(bytesToHex(plain)).toBe(bytesToHex(OTHER))
    expect(bytesToHex(plain)).not.toBe(bytesToHex(OWN))
    expect((await command('GET_PUBKEY')).result).toBe(OTHER_PUBKEY)
  })

  it('ZEROIZE during asynchronous DB derivation prevents a stale key response', async () => {
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const pause = gate(), derive = crypto.subtle.deriveKey.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'deriveKey').mockImplementation(async (...args) => {
      const key = await derive(...args); pause.entered(); await pause.waiting; return key
    })
    const pending = command('DERIVE_DB_KEY'); await pause.reached
    expect((await command('ZEROIZE')).type).toBe('OK')
    pause.release()
    expect((await pending).type).toBe('ERROR')
    expect((await command('GET_PUBKEY')).error).toContain('CRYPTO_NO_KEY')
  })

  it('ZEROIZE during migration encryption cannot restore the decrypted private key', async () => {
    const blob = await legacyBlob(OTHER)
    await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
    const pause = gate(), encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'encrypt').mockImplementation(async (...args) => {
      const ciphertext = await encrypt(...args); pause.entered(); await pause.waiting; return ciphertext
    })
    const pending = command('UNWRAP_PRIVKEY_PRF', blob); await pause.reached
    await command('ZEROIZE'); pause.release()
    const reply = await pending
    expect(reply.type).toBe('ERROR'); expect(reply.result).toBeUndefined()
    expect((await command('GET_PUBKEY')).error).toContain('CRYPTO_NO_KEY')
  })
})

it('DB derivation refuses to label the current worker key as another identity', async () => {
  await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
  expect((await command('DERIVE_DB_KEY', { expectedPubkey: OTHER_PUBKEY })).type).toBe('ERROR')
  const allowed = await command('DERIVE_DB_KEY', { expectedPubkey: OWN_PUBKEY })
  expect(allowed.type).toBe('DERIVE_DB_KEY'); expect((allowed.result as CryptoKey).extractable).toBe(false)
})

it('PASSKEY_DESKTOP_HANDOFF encrypts only the unwrapped blob without touching worker key', async () => {
  const blob = await legacyBlob(OTHER)
  await command('STORE_KEY', { keyHex: bytesToHex(OWN) })
  const desktopKp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const desktopPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', desktopKp.publicKey))
  const sessionId = '0123456789abcdef0123456789abcdef'

  const reply = await command('PASSKEY_DESKTOP_HANDOFF', {
    prfOutput: blob.prfOutput,
    iv: blob.iv,
    ct: blob.ct,
    expectedPubkey: OTHER_PUBKEY,
    desktopPubRaw,
    sessionId,
  })
  expect(reply.type).toBe('PASSKEY_DESKTOP_HANDOFF')
  // Current worker key must remain untouched
  expect((await command('GET_PUBKEY')).result).toBe(OWN_PUBKEY)

  const res = reply.result as { pubkey: string; ephemPub: ArrayBuffer; iv: ArrayBuffer; ct: ArrayBuffer }
  expect(res.pubkey).toBe(OTHER_PUBKEY)
  const ephemPub = await crypto.subtle.importKey('raw', res.ephemPub, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemPub }, desktopKp.privateKey, 256)
  const hkdf = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
  const wrapKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(sessionId),
      info: new TextEncoder().encode('flectos-desktop-passkey-handoff-v1'),
    },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(res.iv),
      additionalData: new TextEncoder().encode(`${sessionId}:${OTHER_PUBKEY}`),
    },
    wrapKey,
    res.ct,
  )
  expect(bytesToHex(new Uint8Array(plain))).toBe(bytesToHex(OTHER))
})
