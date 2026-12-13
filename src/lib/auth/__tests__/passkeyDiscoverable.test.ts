// Sblocco passkey discoverable e compatibilità con password manager esterni
// (Android Credential Manager / Bitwarden / Proton Pass / 1Password / iCloud).
//
// Prima di questo fix, se in localStorage era rimasto un vecchio blob (es. da
// Google Password Manager), `unlockWithPasskey()`, `unlockWithPasskeyFor()` e
// `sealWithPasskey()` passavano il vecchio `credentialId` in `allowCredentials`:
// Android/Chrome puntavano dritti a Google invece di mostrare il selettore con
// le passkey dei gestori esterni, e comunque un `credentialId` diverso per la
// stessa pubkey falliva la decifratura contro il blob locale stantio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const PK_A = 'aa'.repeat(32)
const PK_B = 'bb'.repeat(32)
const CRED_OLD_BYTES = new Uint8Array([1, 2, 3, 4])
const CRED_NEW_BYTES = new Uint8Array([9, 8, 7, 6])
const CRED_OLD_B64 = btoa(String.fromCharCode(...CRED_OLD_BYTES))
const CRED_NEW_B64 = btoa(String.fromCharCode(...CRED_NEW_BYTES))

const mockUnwrap = vi.hoisted(() => vi.fn())
const mockPoolGet = vi.hoisted(() => vi.fn())
const mockPoolClose = vi.hoisted(() => vi.fn())

vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    unwrapPrivkeyWithPrf: mockUnwrap,
    signEvent: vi.fn(),
  }),
}))

vi.mock('nostr-tools', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nostr-tools')>()
  return {
    ...actual,
    SimplePool: class {
      get = mockPoolGet
      close = mockPoolClose
      publish = vi.fn(() => [Promise.resolve()])
    },
  }
})

vi.mock('../../../store/relayStore', () => ({
  useRelayStore: { getState: () => ({ relays: ['wss://relay.example'] }) },
}))

import {
  unlockWithPasskey,
  unlockWithPasskeyFor,
  sealWithPasskey,
  openWithPasskey,
} from '../passkey'

function hexToBuf(hex: string): ArrayBuffer {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out.buffer
}

function makeAssertion(rawId: Uint8Array, userHandleHex: string, prfByte = 0x42): PublicKeyCredential {
  const prf = new Uint8Array(32).fill(prfByte).buffer
  return {
    rawId: rawId.buffer.slice(rawId.byteOffset, rawId.byteOffset + rawId.byteLength),
    response: { userHandle: hexToBuf(userHandleHex) },
    getClientExtensionResults: () => ({ prf: { results: { first: prf } } }),
  } as unknown as PublicKeyCredential
}

function installStorage() {
  const map = new Map<string, string>()
  const storage: Storage = {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k) },
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
  vi.stubGlobal('localStorage', storage)
  return map
}

function seedLocalBlob(pubkey: string, credentialId: string, ct = btoa('ct-old')) {
  localStorage.setItem(
    `flectos-passkey-${pubkey}`,
    JSON.stringify({ v: 2, credentialId, iv: btoa('123456789012'), ct, kdfSalt: btoa('0123456789abcdef'), loginMethod: 'generated' }),
  )
}

describe('passkey discoverable (compatibilità gestori esterni)', () => {
  let credGet: ReturnType<typeof vi.fn>

  beforeEach(() => {
    installStorage()
    mockUnwrap.mockReset().mockResolvedValue({ rewrapped: null })
    mockPoolGet.mockReset().mockResolvedValue(null)
    mockPoolClose.mockReset()
    credGet = vi.fn()
    vi.stubGlobal('window', { PublicKeyCredential: function PublicKeyCredential() {} })
    vi.stubGlobal('navigator', {
      credentials: {
        create: vi.fn(),
        get: credGet,
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('unlockWithPasskey su device vergine usa allowCredentials: [] senza hints (compatibile Brave + Proton Pass)', async () => {
    credGet.mockResolvedValue(makeAssertion(CRED_NEW_BYTES, PK_A))
    const remoteBlob = {
      v: 2,
      credentialId: CRED_NEW_B64,
      iv: btoa('abcdefghijkl'),
      ct: btoa('ct-proton'),
      kdfSalt: btoa('fedcba9876543210'),
      loginMethod: 'generated',
    }
    mockPoolGet.mockResolvedValue({ content: JSON.stringify(remoteBlob) })

    const res = await unlockWithPasskey()
    expect(res).toEqual({ pubkey: PK_A, loginMethod: 'generated' })
    const opts = credGet.mock.calls[0][0].publicKey
    expect(opts.allowCredentials).toEqual([])
    expect(opts.hints).toBeUndefined()
    expect(mockPoolGet).toHaveBeenCalledTimes(1)
    expect(mockUnwrap).toHaveBeenCalledTimes(1)
  })

  it('unlockWithPasskey con passkey locale la passa in allowCredentials senza hints', async () => {
    seedLocalBlob(PK_A, CRED_OLD_B64)
    credGet.mockResolvedValue(makeAssertion(CRED_OLD_BYTES, PK_A))

    const res = await unlockWithPasskey()
    expect(res).toEqual({ pubkey: PK_A, loginMethod: 'generated' })
    const opts = credGet.mock.calls[0][0].publicKey
    expect(opts.allowCredentials).toHaveLength(1)
    expect(new Uint8Array(opts.allowCredentials[0].id)).toEqual(CRED_OLD_BYTES)
    expect(opts.hints).toBeUndefined()
    expect(mockPoolGet).not.toHaveBeenCalled()
    expect(mockUnwrap).toHaveBeenCalledTimes(1)
  })

  it('se l\'utente sceglie una passkey diversa per la stessa pubkey, scarica il backup NIP-78 e aggiorna la cache locale', async () => {
    seedLocalBlob(PK_A, CRED_OLD_B64, btoa('ct-google'))
    credGet.mockResolvedValue(makeAssertion(CRED_NEW_BYTES, PK_A, 0x77))
    const remoteBlob = {
      v: 2,
      credentialId: CRED_NEW_B64,
      iv: btoa('abcdefghijkl'),
      ct: btoa('ct-external-pm'),
      kdfSalt: btoa('fedcba9876543210'),
      loginMethod: 'generated',
    }
    mockPoolGet.mockResolvedValue({ content: JSON.stringify(remoteBlob) })

    const res = await unlockWithPasskey()
    expect(res).toEqual({ pubkey: PK_A, loginMethod: 'generated' })
    expect(mockPoolGet).toHaveBeenCalledTimes(1)
    expect(mockUnwrap).toHaveBeenCalledTimes(1)
    const cached = JSON.parse(localStorage.getItem(`flectos-passkey-${PK_A}`)!)
    expect(cached.credentialId).toBe(CRED_NEW_B64)
  })

  it('unlockWithPasskeyFor rifiuta una pubkey diversa PRIMA di toccare il worker', async () => {
    credGet.mockResolvedValue(makeAssertion(CRED_NEW_BYTES, PK_B))

    await expect(unlockWithPasskeyFor(PK_A)).rejects.toThrow()
    const opts = credGet.mock.calls[0][0].publicKey
    expect(opts.allowCredentials).toEqual([])
    expect(opts.hints).toBeUndefined()
    expect(mockUnwrap).not.toHaveBeenCalled()
    expect(mockPoolGet).not.toHaveBeenCalled()
  })

  it('sealWithPasskey usa le passkey locali se presenti (senza hints) e openWithPasskey punta alla credenziale che ha cifrato il segreto', async () => {
    seedLocalBlob(PK_A, CRED_OLD_B64)
    credGet.mockResolvedValue(makeAssertion(CRED_NEW_BYTES, PK_A, 0x55))

    const sealed = await sealWithPasskey('sessione-segreta')
    expect(credGet.mock.calls[0][0].publicKey.allowCredentials).toHaveLength(1)
    expect(credGet.mock.calls[0][0].publicKey.hints).toBeUndefined()
    expect(sealed.credentialId).toBe(CRED_NEW_B64)

    const opened = await openWithPasskey(sealed)
    expect(opened).toBe('sessione-segreta')
    const openAllow = credGet.mock.calls[1][0].publicKey.allowCredentials
    expect(openAllow).toHaveLength(1)
    expect(new Uint8Array(openAllow[0].id)).toEqual(CRED_NEW_BYTES)
  })
})
