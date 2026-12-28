import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

// The persistence/stores/AES operations under test are real. Only independent
// services and automatic key-ready broadcasting are disabled for deterministic
// control over the same rehydrate/flush order used during account switches.
vi.mock('../../lib/crypto/dbKeyEvents', () => ({ flushDbKeyReady: () => {}, registerRehydrate: () => {} }))
vi.mock('../../lib/db/database', () => ({ openDbForIdentity: async () => {}, closeDb: async () => {} }))
vi.mock('../../lib/media/mediaCrypto', () => ({ revokeAllDecryptedMedia: () => {} }))
vi.mock('../../lib/push/pushClient', () => ({ syncPushForActiveIdentity: async () => {}, deregisterPushFromGateway: async () => {} }))
vi.mock('../../lib/nostr/remoteSigner', () => ({ restoreBunkerSession: () => {}, disconnectBunker: () => {} }))
vi.mock('../../lib/nostr/profile', () => ({ cancelBackgroundProfileRetries: () => {} }))
vi.mock('../../lib/calls/iceServers', () => ({ clearIceCache: () => {} }))

const A = 'a'.repeat(64), B = 'b'.repeat(64), PEER_A = 'c'.repeat(64), PEER_B = 'd'.repeat(64)
const memory = new Map<string, string>()
const cases = [
  { name: 'flectos-nicknames', load: async () => (await import('../nicknameStore')).useNicknameStore,
    write: (s: any, owner: string) => s.setNickname(owner === A ? PEER_A : PEER_B, owner === A ? 'ONLY-A' : 'ONLY-B'), field: 'nicknames' },
  { name: 'flectos-contacts', load: async () => (await import('../contactsStore')).useContactsStore,
    write: (s: any, owner: string) => s.addContact(owner, owner === A ? PEER_A : PEER_B), field: 'contacts' },
  { name: 'flectos-blocked-users', load: async () => (await import('../blockStore')).useBlockStore,
    write: (s: any, owner: string) => s.block(owner, owner === A ? PEER_A : PEER_B), field: 'blocked' },
  { name: 'nostr-profiles', load: async () => (await import('../profileStore')).useProfileStore,
    write: (s: any, owner: string) => s.setProfile({ pubkey: owner === A ? PEER_A : PEER_B, name: owner === A ? 'ONLY-A' : 'ONLY-B', fetchedAt: 1700000000 }), field: 'profiles' },
  { name: 'flectos-identity-changes', load: async () => (await import('../identityChangeStore')).useIdentityChangeStore,
    write: (s: any, owner: string) => s.segnala(owner === A ? PEER_A : PEER_B, [{ campo: 'nome', prima: 'before', dopo: owner === A ? 'ONLY-A' : 'ONLY-B' }], 1700000000), field: 'pending' },
  { name: 'flectos-turn-override', load: async () => (await import('../turnOverrideStore')).useTurnOverrideStore,
    write: (s: any, owner: string) => s.setOverride(`turn:${owner === A ? 'ONLY-A' : 'ONLY-B'}.example`, 'user', 'credential'), field: 'url' },
  { name: 'flectos-pinned-messages', load: async () => (await import('../pinnedMessagesStore')).usePinnedMessagesStore,
    write: (s: any, owner: string) => s.applyPin(owner, owner === A ? PEER_A : PEER_B, owner === A ? 'ONLY-A' : 'ONLY-B', true, 1700000000, owner), field: 'pins' },
  { name: 'flectos-declined-group-invites', load: async () => (await import('../declinedGroupInvitesStore')).useDeclinedGroupInvitesStore,
    write: (s: any, owner: string) => s.markDeclined(owner, owner === A ? 'ONLY-A' : 'ONLY-B', owner === A ? PEER_A : PEER_B), field: 'declined' },
  { name: 'flectos-deleted-messages', load: async () => (await import('../deletedMessagesStore')).useDeletedMessagesStore,
    write: (s: any, owner: string) => s.markDeleted(owner, owner === A ? 'ONLY-A' : 'ONLY-B', owner === A ? PEER_A : PEER_B), field: 'deleted' },
  { name: 'flectos-ephemeral-timers', load: async () => (await import('../ephemeralTimerStore')).useEphemeralTimerStore,
    write: (s: any, owner: string) => s.setTimer(owner, owner === A ? PEER_A : PEER_B, owner === A ? 60 : 120, 1700000000), field: 'timers' },
  { name: 'flectos-hidden-messages', load: async () => (await import('../hiddenMessagesStore')).useHiddenMessagesStore,
    write: (s: any, owner: string) => s.hide(owner, owner === A ? 'ONLY-A' : 'ONLY-B'), field: 'hidden' },
  { name: 'flectos-left-groups', load: async () => (await import('../leftGroupsStore')).useLeftGroupsStore,
    write: (s: any, owner: string) => s.markLeft(owner, owner === A ? 'ONLY-A' : 'ONLY-B'), field: 'left' },
  { name: 'nostr-conversation-prefs', load: async () => (await import('../conversationPrefsStore')).useConversationPrefsStore,
    write: (s: any, owner: string) => s.toggleMute(owner, owner === A ? PEER_A : PEER_B), field: 'muted' },
]
let auth: typeof import('../authStore').useAuthStore
let keys: typeof import('../../lib/crypto/keys')
let policy: typeof import('../../lib/db/atRestPolicy')
let posture: typeof import('../atRestStore').useAtRestStore
async function activate(owner: string, key = true) {
  auth.setState({ publicKey: owner, loginMethod: 'nip07', isAuthenticated: !!owner })
  policy.setDeferredWriteOwner(owner)
  if (key && owner) await keys.setDbKeyFromRawHex((owner === A ? '01' : '02').repeat(32), owner)
  else keys.clearDbKey()
}
async function persisted(name: string, owner: string) {
  await vi.waitFor(() => expect(memory.get(`${name}::${owner}`)).toMatch(/^enc:/))
  const raw = memory.get(`${name}::${owner}`)!
  const bytes = Uint8Array.from(atob(raw.slice(4)), char => char.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(owner === A ? 1 : 2), 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12))
  return JSON.parse(new TextDecoder().decode(plain))
}
beforeEach(async () => {
  vi.resetModules(); memory.clear()
  vi.stubGlobal('localStorage', { getItem: (name: string) => memory.get(name) ?? null,
    setItem: (name: string, value: string) => { memory.set(name, value) }, removeItem: (name: string) => { memory.delete(name) },
    clear: () => memory.clear(), key: (index: number) => [...memory.keys()][index] ?? null, get length() { return memory.size } })
  auth = (await import('../authStore')).useAuthStore
  keys = await import('../../lib/crypto/keys')
  policy = await import('../../lib/db/atRestPolicy')
  posture = (await import('../atRestStore')).useAtRestStore
  policy.drainDeferredWritesForTest(); posture.setState({ richiesta: true, plaintextOptIn: false })
  await activate(A)
})
afterEach(() => { policy.drainDeferredWritesForTest(); keys.clearDbKey(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('R03 metadata singletons respect the encrypted storage owner', () => {
  it.each(cases)('$name: A → fresh B → A restores A without leaking state or premature writes', async fixture => {
    const store = await fixture.load() as any
    await store.persist.rehydrate()
    fixture.write(store.getState(), A)
    const a = (await persisted(fixture.name, A)).state
    const rawA = memory.get(`${fixture.name}::${A}`)
    await activate(B)
    const loading = store.persist.rehydrate()
    // Reset happens before the asynchronous read: no window where a B edit
    // sees the old A map and persists it under B's key.
    expect(store.getState()[fixture.field]).toEqual(fixture.field === 'url' ? '' : {})
    await loading
    expect(memory.has(`${fixture.name}::${B}`)).toBe(false)
    expect(memory.get(`${fixture.name}::${A}`)).toBe(rawA)
    fixture.write(store.getState(), B)
    const b = (await persisted(fixture.name, B)).state
    expect(JSON.stringify(b)).not.toContain(PEER_A)
    expect(JSON.stringify(b)).not.toContain('ONLY-A')
    const rawB = memory.get(`${fixture.name}::${B}`)
    await activate(A); await store.persist.rehydrate()
    expect(store.getState()[fixture.field]).toEqual(a[fixture.field])
    expect(memory.get(`${fixture.name}::${B}`)).toBe(rawB)
    expect(store.getState()).toHaveProperty(fixture.field)
  })

  it('keeps a nickname queued before the first key when key-ready rehydrate runs before flush', async () => {
    await activate(A, false)
    const store = (await import('../nicknameStore')).useNicknameStore
    await store.persist.rehydrate()
    store.getState().setNickname(PEER_A, 'pending-A')
    expect(memory.has(`flectos-nicknames::${A}`)).toBe(false)
    await activate(A)
    await store.persist.rehydrate()
    expect(store.getState().getNickname(PEER_A)).toBe('pending-A')
    await policy.flushDeferredWrites()
    expect((await persisted('flectos-nicknames', A)).state.nicknames[PEER_A]).toBe('pending-A')
  })

  it('retains only the correct owner’s pending session edits over A → B → A before its first key', async () => {
    await activate(A, false)
    const store = (await import('../nicknameStore')).useNicknameStore
    await store.persist.rehydrate(); store.getState().setNickname(PEER_A, 'pending-A')
    await activate(B, false); await store.persist.rehydrate()
    expect(store.getState().nicknames).toEqual({})
    store.getState().setNickname(PEER_B, 'pending-B')
    await activate(A, false); await store.persist.rehydrate()
    expect(store.getState().nicknames).toEqual({ [PEER_A]: 'pending-A' })
    await activate(A); await store.persist.rehydrate(); await policy.flushDeferredWrites()
    expect((await persisted('flectos-nicknames', A)).state.nicknames).toEqual({ [PEER_A]: 'pending-A' })
    expect(memory.has(`flectos-nicknames::${B}`)).toBe(false)
  })

  it('clears locked block data and keeps fail-closed without clobbering its encrypted blob', async () => {
    const store = (await import('../blockStore')).useBlockStore
    await store.persist.rehydrate(); store.getState().block(A, PEER_A)
    await persisted('flectos-blocked-users', A)
    const raw = memory.get(`flectos-blocked-users::${A}`)
    await activate(A, false); await store.persist.rehydrate()
    expect(store.getState().blocked).toEqual({})
    expect(store.getState().idratato).toBe(false)
    expect(store.getState().isBlocked(A, PEER_B)).toBe(true)
    expect(memory.get(`flectos-blocked-users::${A}`)).toBe(raw)
    await activate(A); await store.persist.rehydrate()
    expect(store.getState().listBlocked(A)).toEqual([PEER_A])
    expect(store.getState().isBlocked(A, PEER_B)).toBe(false)
  })

  it('clears session caches at logout and never reads unscoped legacy data without an identity', async () => {
    await activate(A, false)
    const store = (await import('../nicknameStore')).useNicknameStore
    await store.persist.rehydrate(); store.getState().setNickname(PEER_A, 'unsaved-A')
    memory.set('flectos-nicknames', JSON.stringify({ state: { nicknames: { [PEER_A]: 'legacy-A' } }, version: 0 }))
    await activate('', false); await store.persist.rehydrate()
    expect(store.getState().nicknames).toEqual({})
    memory.delete('flectos-nicknames')
    await activate(A, false); await store.persist.rehydrate()
    expect(store.getState().nicknames).toEqual({})
  })

  it('a delayed read from A cannot restore A maps after B has become current', async () => {
    const store = (await import('../nicknameStore')).useNicknameStore
    await store.persist.rehydrate(); store.getState().setNickname(PEER_A, 'ONLY-A')
    await persisted('flectos-nicknames', A)
    let entered!: () => void, resume!: () => void
    const reached = new Promise<void>(resolve => { entered = resolve })
    const paused = new Promise<void>(resolve => { resume = resolve })
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      const result = await decrypt(...args); entered(); await paused; return result
    })
    const a = store.persist.rehydrate(); await reached
    await activate(B); await store.persist.rehydrate()
    store.getState().setNickname(PEER_B, 'ONLY-B')
    resume(); await a
    expect(store.getState().nicknames).toEqual({ [PEER_B]: 'ONLY-B' })
    expect(JSON.stringify((await persisted('flectos-nicknames', B)).state)).not.toContain('ONLY-A')
  })

  it('still reads the legacy JSON format for the authenticated owner', async () => {
    memory.set('flectos-nicknames', JSON.stringify({ state: { nicknames: { [PEER_A]: 'legacy' } }, version: 0 }))
    const store = (await import('../nicknameStore')).useNicknameStore
    await store.persist.rehydrate()
    expect(store.getState().getNickname(PEER_A)).toBe('legacy')
    expect(typeof store.getState().setNickname).toBe('function')
  })
})
