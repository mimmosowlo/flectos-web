import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const { worker } = vi.hoisted(() => ({ worker: { key: null as CryptoKey | null, decrypt: null as (() => Promise<string>) | null, derive: null as (() => Promise<CryptoKey>) | null } }))
vi.mock('../workerClient', () => ({ getCryptoWorker: () => ({ deriveDbKey: async () => worker.derive ? worker.derive() : worker.key, storeKey: async () => {}, zeroize: async () => {} }) }))
vi.mock('../dbKeyEvents', () => ({ flushDbKeyReady: () => {}, registerRehydrate: () => {} }))
vi.mock('../../db/database', () => ({ openDbForIdentity: async (_pubkey: string, activate?: () => void) => { activate?.() }, closeDb: async () => {}, rewriteAllPlaintext: async () => {} }))
vi.mock('../../nostr/remoteSigner', () => ({ restoreBunkerSession: () => {}, disconnectBunker: () => {}, getSigner: () => ({ nip44: { decrypt: () => worker.decrypt!() } }) }))
vi.mock('../../media/mediaCrypto', () => ({ revokeAllDecryptedMedia: () => {} }))
vi.mock('../../push/pushClient', () => ({ syncPushForActiveIdentity: async () => {}, deregisterPushFromGateway: async () => {} }))
vi.mock('../../nostr/profile', () => ({ cancelBackgroundProfileRetries: () => {} }))
vi.mock('../../calls/iceServers', () => ({ clearIceCache: () => {} }))
import { useAuthStore } from '../../../store/authStore'
import { useSettingsStore } from '../../../store/settingsStore'
import { useAtRestStore } from '../../../store/atRestStore'
import { createEncryptedStorage, rewriteEncryptedStoragePlaintext } from '../encryptedStorage'
import { clearDbKey, setDbKeyFromRawHex, getDbKey, adoptStoredKey } from '../keys'
import { drainDeferredWritesForTest, setDeferredWriteOwner, flushDeferredWrites, deferredWriteCount } from '../../db/atRestPolicy'
import { downgradeRemoteAtRest, ensureRemoteDbKeyReady } from '../../nostr/remoteDbKey'
const A = 'a'.repeat(64), B = 'b'.repeat(64)
const memory = new Map<string, string>()
function storage(): Storage {
  return new Proxy({ getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v) }, removeItem: (k: string) => { memory.delete(k) }, clear: () => memory.clear(), key: (i: number) => [...memory.keys()][i] ?? null, get length() { return memory.size } }, { ownKeys: () => [...memory.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }) as Storage
}
async function key(byte: number) { return crypto.subtle.importKey('raw', new Uint8Array(32).fill(byte), 'AES-GCM', false, ['encrypt', 'decrypt']) }
async function decrypt(raw: string, k: CryptoKey) {
  const bytes = Uint8Array.from(atob(raw.slice(4)), c => c.charCodeAt(0))
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, k, bytes.slice(12)))
}
beforeEach(() => {
  worker.derive = null; vi.stubGlobal('localStorage', storage()); memory.clear(); drainDeferredWritesForTest(); clearDbKey()
  useAuthStore.setState({ publicKey: A, loginMethod: 'nip07', isAuthenticated: true })
  setDeferredWriteOwner(A); useAtRestStore.setState({ richiesta: true, plaintextOptIn: false })
})
afterEach(() => { drainDeferredWritesForTest(); clearDbKey(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
it('real setAuth(passkey) cannot flush A metadata using B key; A resumes with A key', async () => {
  const s = createEncryptedStorage(); await s.setItem('contacts', 'A private contacts')
  worker.key = await key(2)
  await useAuthStore.getState().setAuth({ publicKey: B, loginMethod: 'nsec', keyInWorker: true })
  await flushDeferredWrites()
  expect(memory.get('contacts::' + A)).toBeUndefined(); expect(deferredWriteCount()).toBe(0)
  useAuthStore.setState({ publicKey: A, loginMethod: 'nip07' }); setDeferredWriteOwner(A)
  expect(getDbKey()).toBeNull(); expect(deferredWriteCount()).toBe(1)
  await setDbKeyFromRawHex('01'.repeat(32), A); await flushDeferredWrites()
  const raw = memory.get('contacts::' + A)!
  expect(await decrypt(raw, await key(1))).toBe('A private contacts')
  await expect(decrypt(raw, worker.key)).rejects.toThrow()
})
it('removal cancels a deferred metadata write and prevents resurrection', async () => {
  const s = createEncryptedStorage(); await s.setItem('contacts', 'deleted'); await s.removeItem('contacts')
  await setDbKeyFromRawHex('01'.repeat(32), A); await flushDeferredWrites()
  expect(memory.has('contacts::' + A)).toBe(false)
})
it('deliberate encryption opt-out preserves existing encrypted metadata and saves new writes', async () => {
  await setDbKeyFromRawHex('01'.repeat(32), A)
  const s = createEncryptedStorage(); await s.setItem('contacts', 'existing contacts')
  expect(memory.get('contacts::' + A)).toMatch(/^enc:/)
  await downgradeRemoteAtRest(A)
  expect(memory.get('contacts::' + A)).toBe('existing contacts')
  expect(getDbKey()).toBeNull(); expect(useAtRestStore.getState().richiesta).toBe(false)
  await s.setItem('nicknames', 'new nicknames')
  expect(memory.get('nicknames::' + A)).toBe('new nicknames'); expect(deferredWriteCount()).toBe(0)
})
it('opt-out rewrites only the current identity, including legacy data', async () => {
  await setDbKeyFromRawHex('01'.repeat(32), A)
  await createEncryptedStorage().setItem('legacy', 'A secret')
  memory.set('legacy', memory.get('legacy::' + A)!)
  memory.set('contacts::' + B, 'enc:opaque-B-data')
  await rewriteEncryptedStoragePlaintext(A)
  expect(memory.get('legacy::' + A)).toBe('A secret'); expect(memory.get('contacts::' + B)).toBe('enc:opaque-B-data')
})
it('a remote key for an inactive identity is rejected', async () => {
  expect(await setDbKeyFromRawHex('02'.repeat(32), B)).toBe(false)
  expect(getDbKey()).toBeNull()
})

it('opt-out waits for active encryption and preserves an update arriving during the transition', async () => {
  await setDbKeyFromRawHex('01'.repeat(32), A)
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>(r => { entered = r }), pause = new Promise<void>(r => { resume = r })
  const original = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => { entered(); await pause; return original(...args) })
  const s = createEncryptedStorage()
  const saving = s.setItem('contacts', 'old contacts'); await started
  const optingOut = downgradeRemoteAtRest(A)
  await s.setItem('contacts', 'latest contacts during opt-out')
  resume(); await saving; await optingOut
  expect(memory.get('contacts::' + A)).toBe('latest contacts during opt-out')
  expect(deferredWriteCount()).toBe(0); expect(getDbKey()).toBeNull()
})
it('late remote signer response after timeout cannot reinstall a DB key', async () => {
  vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {})
  useSettingsStore.setState({ encryptAtRestRemote: true })
  let reply!: (value: string) => void
  worker.decrypt = () => new Promise(r => { reply = r })
  memory.set('flectos-dbkey-' + A, 'existing-escrow-ciphertext')
  const ready = ensureRemoteDbKeyReady(A, 'nip07')
  await vi.advanceTimersByTimeAsync(8001); await ready
  expect(getDbKey()).toBeNull()
  reply('01'.repeat(32)); await vi.advanceTimersByTimeAsync(1)
  expect(getDbKey()).toBeNull(); expect(useAtRestStore.getState().richiesta).toBe(true)
})

it('an invalidated key adoption rejects rather than allowing its stale setAuth to continue', async () => {
  const Akey = await key(1), Bkey = await key(2)
  let firstReply!: (value: CryptoKey) => void
  worker.derive = () => new Promise(r => { firstReply = r })
  const stale = adoptStoredKey(A, false)
  worker.derive = async () => Bkey
  await adoptStoredKey(B, false)
  firstReply(Akey)
  await expect(stale).rejects.toThrow('KEY_IDENTITY_CHANGED')
  expect(getDbKey()).toBeNull() // auth is A while the adopted key belongs to B
})


it('hydration encrypts scoped historical plaintext without assigning an ambiguous legacy blob', async () => {
  const s = createEncryptedStorage()
  memory.set('nicknames::' + A, 'A historical private metadata')
  memory.set('ambiguous-unscoped', 'unknown-owner metadata')
  await setDbKeyFromRawHex('01'.repeat(32), A)
  expect(await s.getItem('nicknames')).toBe('A historical private metadata')
  expect(memory.get('nicknames::' + A)).toMatch(/^enc:/)
  expect(await decrypt(memory.get('nicknames::' + A)!, await key(1))).toBe('A historical private metadata')
  expect(await s.getItem('ambiguous-unscoped')).toBe('unknown-owner metadata')
  expect(memory.has('ambiguous-unscoped::' + A)).toBe(false)
  expect(memory.get('ambiguous-unscoped')).toBe('unknown-owner metadata')
})

it.each(['write', 'delete', 'switch', 'opt-out'] as const)('metadata upgrade does not clobber %s while encryption is pending', async action => {
  const s = createEncryptedStorage(), name = 'legacy-scoped'
  memory.set(name + '::' + A, 'A historical metadata')
  await setDbKeyFromRawHex('01'.repeat(32), A)
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>(r => { entered = r }), pause = new Promise<void>(r => { resume = r })
  const original = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => { entered(); await pause; return original(...args) })
  const reading = s.getItem(name); await started
  if (action === 'write') await s.setItem(name, 'newer metadata')
  if (action === 'delete') await s.removeItem(name)
  if (action === 'switch') { useAuthStore.setState({ publicKey: B }); await setDbKeyFromRawHex('02'.repeat(32), B) }
  if (action === 'opt-out') useAtRestStore.setState({ richiesta: false })
  resume(); await reading
  const raw = memory.get(name + '::' + A)
  if (action === 'write') expect(await decrypt(raw!, await key(1))).toBe('newer metadata')
  else if (action === 'delete') expect(raw).toBeUndefined()
  else expect(raw).toBe('A historical metadata')
  if (action === 'switch') expect(memory.has(name + '::' + B)).toBe(false)
})
