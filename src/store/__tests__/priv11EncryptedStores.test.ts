import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/crypto/dbKeyEvents', () => ({ flushDbKeyReady: () => {}, registerRehydrate: () => {} }))
vi.mock('../../lib/db/database', () => ({ openDbForIdentity: async () => {}, closeDb: async () => {}, deleteIdentityDb: async () => {} }))
vi.mock('../../lib/media/mediaCrypto', () => ({ revokeAllDecryptedMedia: () => {} }))
vi.mock('../../lib/push/pushClient', () => ({ syncPushForActiveIdentity: async () => {}, deregisterPushFromGateway: async () => {} }))
vi.mock('../../lib/nostr/remoteSigner', () => ({ restoreBunkerSession: () => {}, disconnectBunker: () => {} }))
vi.mock('../../lib/nostr/profile', () => ({ cancelBackgroundProfileRetries: () => {} }))
vi.mock('../../lib/calls/iceServers', () => ({ clearIceCache: () => {} }))
vi.mock('../../lib/auth/passkey', () => ({ unlockWithPasskeyFor: vi.fn(), hasPasskey: vi.fn(), clearPasskey: vi.fn() }))

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const PEER = 'c'.repeat(64)
const RUMOR = 'd'.repeat(64)
const memory = new Map<string, string>()

let auth: typeof import('../authStore').useAuthStore
let keys: typeof import('../../lib/crypto/keys')
let policy: typeof import('../../lib/db/atRestPolicy')
let posture: typeof import('../atRestStore').useAtRestStore

async function activate(owner: string, key = true) {
  auth.setState({ publicKey: owner, loginMethod: 'generated', isAuthenticated: !!owner })
  policy.setDeferredWriteOwner(owner)
  if (key && owner) await keys.setDbKeyFromRawHex((owner === A ? '01' : '02').repeat(32), owner)
  else keys.clearDbKey()
}

async function decryptScoped(name: string, owner: string) {
  await vi.waitFor(() => expect(memory.get(`${name}::${owner}`)).toMatch(/^enc:/))
  const raw = memory.get(`${name}::${owner}`)!
  const bytes = Uint8Array.from(atob(raw.slice(4)), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(owner === A ? 1 : 2), 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12))
  return JSON.parse(new TextDecoder().decode(plain))
}

beforeEach(async () => {
  vi.resetModules()
  memory.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => { memory.set(k, v) },
    removeItem: (k: string) => { memory.delete(k) },
    clear: () => memory.clear(),
    key: (i: number) => [...memory.keys()][i] ?? null,
    get length() { return memory.size },
  })
  auth = (await import('../authStore')).useAuthStore
  keys = await import('../../lib/crypto/keys')
  policy = await import('../../lib/db/atRestPolicy')
  posture = (await import('../atRestStore')).useAtRestStore
  policy.drainDeferredWritesForTest()
  posture.setState({ richiesta: true, plaintextOptIn: false })
})

afterEach(() => {
  policy.drainDeferredWritesForTest()
  keys.clearDbKey()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('PRIV-11 migrazione legacy multi-account e scrubbing del chiaro', () => {
  it('cifra la slice di A, lascia intatta quella di B e rimuove la chiave legacy dopo B', async () => {
    memory.set(
      'flectos-left-groups',
      JSON.stringify({
        state: { left: { [A]: ['group-a'], [B]: ['group-b'] } },
        version: 0,
      }),
    )

    await activate(A, true)
    const { useLeftGroupsStore } = await import('../leftGroupsStore')
    await useLeftGroupsStore.persist.rehydrate()

    expect(useLeftGroupsStore.getState().isLeft(A, 'group-a')).toBe(true)
    expect(useLeftGroupsStore.getState().isLeft(B, 'group-b')).toBe(false)

    const encA = await decryptScoped('flectos-left-groups', A)
    expect(encA.state.left).toEqual({ [A]: ['group-a'] })

    await vi.waitFor(() => {
      const legacyAfterA = JSON.parse(memory.get('flectos-left-groups')!)
      expect(legacyAfterA.state.left).toEqual({ [B]: ['group-b'] })
    })

    await activate(B, true)
    await useLeftGroupsStore.persist.rehydrate()
    expect(useLeftGroupsStore.getState().isLeft(B, 'group-b')).toBe(true)
    expect(useLeftGroupsStore.getState().isLeft(A, 'group-a')).toBe(false)

    const encB = await decryptScoped('flectos-left-groups', B)
    expect(encB.state.left).toEqual({ [B]: ['group-b'] })

    await vi.waitFor(() => {
      expect(memory.has('flectos-left-groups')).toBe(false)
    })
  })

  it('migra i tombstone V1 (stringa) di deletedMessagesStore a V2 (array) e li cifra', async () => {
    memory.set(
      'flectos-deleted-messages',
      JSON.stringify({
        state: { deleted: { [A]: { [RUMOR]: PEER }, [B]: { [RUMOR]: B } } },
        version: 1,
      }),
    )

    await activate(A, true)
    const { useDeletedMessagesStore } = await import('../deletedMessagesStore')
    await useDeletedMessagesStore.persist.rehydrate()

    expect(useDeletedMessagesStore.getState().deleted[A]?.[RUMOR]).toEqual([PEER])
    expect(useDeletedMessagesStore.getState().isDeletedBy(A, RUMOR, PEER)).toBe(true)
    expect(useDeletedMessagesStore.getState().isDeletedBy(A, RUMOR, PEER.slice(0, 12))).toBe(false)
    expect(useDeletedMessagesStore.getState().deleted[B]).toBeUndefined()

    const encA = await decryptScoped('flectos-deleted-messages', A)
    expect(encA.state.deleted).toEqual({ [A]: { [RUMOR]: [PEER] } })
    expect(encA.version).toBe(2)

    await vi.waitFor(() => {
      const legacyAfterA = JSON.parse(memory.get('flectos-deleted-messages')!)
      expect(legacyAfterA.state.deleted).toEqual({ [B]: { [RUMOR]: B } })
    })
  })

  it('migra conversationPrefsStore preservando le chiamate lette e silenziati per identità', async () => {
    memory.set(
      'nostr-conversation-prefs',
      JSON.stringify({
        state: {
          pinned: { [A]: [PEER], [B]: ['g-b'] },
          muted: { [A]: ['m-a'] },
          verified: {},
          manualUnread: {},
          archived: {},
          callsTabSeenAt: { [A]: 1700000000 },
          chatCallsReadAt: { [A]: { [PEER]: 1700000123 } },
        },
        version: 0,
      }),
    )

    await activate(A, true)
    const { useConversationPrefsStore } = await import('../conversationPrefsStore')
    await useConversationPrefsStore.persist.rehydrate()

    expect(useConversationPrefsStore.getState().isPinned(A, PEER)).toBe(true)
    expect(useConversationPrefsStore.getState().isMuted(A, 'm-a')).toBe(true)
    expect(useConversationPrefsStore.getState().chatCallsReadAt[A]?.[PEER]).toBe(1700000123)
    expect(useConversationPrefsStore.getState().pinned[B]).toBeUndefined()

    const encA = await decryptScoped('nostr-conversation-prefs', A)
    expect(encA.state.pinned).toEqual({ [A]: [PEER] })
    expect(encA.state.chatCallsReadAt).toEqual({ [A]: { [PEER]: 1700000123 } })
  })

  it('removeAccount rimuove anche eventuali slice legacy in chiaro non ancora migrate', async () => {
    memory.set(
      'flectos-ephemeral-timers',
      JSON.stringify({
        state: { timers: { [A]: { [PEER]: { seconds: 60, ts: 1 } }, [B]: { [PEER]: { seconds: 300, ts: 2 } } } },
        version: 0,
      }),
    )
    const { removeAccount } = await import('../../lib/auth/accounts')
    await removeAccount(A)

    const remaining = JSON.parse(memory.get('flectos-ephemeral-timers')!)
    expect(remaining.state.timers).toEqual({ [B]: { [PEER]: { seconds: 300, ts: 2 } } })
  })

  it('gli store necessari al bootstrap restano utilizzabili senza DB key', async () => {
    await activate('', false)
    const { useAccountsStore } = await import('../accountsStore')
    const { useSettingsStore } = await import('../settingsStore')
    expect(Array.isArray(useAccountsStore.getState().accounts)).toBe(true)
    expect(typeof useSettingsStore.getState().encryptAtRestRemote).toBe('boolean')
  })
})
