import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'

let ultima: FakeWS | null = null
class FakeWS {
  static OPEN = 1
  readyState = 1
  onmessage: ((e: { data: string }) => Promise<void>) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  inviati: string[] = []
  constructor(public url: string) { ultima = this }
  send(d: string) { this.inviati.push(d) }
  close() { this.readyState = 3 }
}
const { unwrap } = vi.hoisted(() => ({ unwrap: vi.fn() }))
vi.mock('../nip17', () => ({ unwrapGiftWrapAny: unwrap }))
vi.mock('../nip51Mute', () => ({ signEventAny: vi.fn(async (template: object) => ({ id: 'f'.repeat(64), ...template })) }))
const PUBKEY = 'a'.repeat(64), FRIEND = 'b'.repeat(64), STRANGER = 'c'.repeat(64)
const attesa = () => new Promise(resolve => setTimeout(resolve, 0))
const event = () => finalizeEvent({ kind: 1059, created_at: 1700000000, content: 'ciphertext', tags: [['p', PUBKEY]] }, generateSecretKey())
async function deliver(message: unknown[]) { await ultima!.onmessage!({ data: JSON.stringify(message) }); await attesa() }
async function authenticate() { await deliver(['AUTH', 'challenge']); await deliver(['OK', 'f'.repeat(64), true, '']) }

beforeEach(async () => {
  vi.resetModules(); unwrap.mockReset(); ultima = null
  vi.stubGlobal('WebSocket', FakeWS)
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear() })
  const { useSettingsStore } = await import('../../../store/settingsStore')
  useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com' })
  const { useAuthStore } = await import('../../../store/authStore')
  useAuthStore.setState({ publicKey: PUBKEY, loginMethod: 'nsec' })
  const { useContactsStore } = await import('../../../store/contactsStore')
  useContactsStore.setState({ contacts: { [PUBKEY]: [FRIEND] } })
})
afterEach(() => vi.unstubAllGlobals())

describe('R04 selective cleanup over one authenticated socket', () => {
  it('scans after AUTH and sends only decrypted stranger IDs; self/contact/group/unreadable survive', async () => {
    const own = event(), friend = event(), stranger = event(), group = event(), unreadable = event()
    const rumors = new Map([
      [own.id, { senderPubkey: PUBKEY }], [friend.id, { senderPubkey: FRIEND }],
      [stranger.id, { senderPubkey: STRANGER }], [group.id, { senderPubkey: STRANGER, groupId: 'known-group' }],
    ])
    unwrap.mockImplementation(async (wrap: { id: string }) => {
      if (!rumors.has(wrap.id)) throw new Error('cannot decrypt')
      return rumors.get(wrap.id)
    })
    const { purgeInbox } = await import('../inbox')
    const result = purgeInbox(PUBKEY, 'nsec'); await attesa()
    expect(ultima!.inviati).toEqual([])
    await deliver(['AUTH', 'challenge'])
    expect(ultima!.inviati.some(msg => msg.includes('CLEANUP_SCAN'))).toBe(false)
    await deliver(['OK', 'f'.repeat(64), true, ''])
    expect(JSON.parse(ultima!.inviati[ultima!.inviati.length - 1]!)).toEqual(['CLEANUP_SCAN', ''])
    await deliver(['CLEANUP_SCAN', { events: [own, friend, stranger, group, unreadable], cursor: 'd'.repeat(64), done: true }])
    expect(JSON.parse(ultima!.inviati[ultima!.inviati.length - 1]!)).toEqual(['PURGE', [stranger.id]])
    await deliver(['OK', 'purge', true, 'purged: 1'])
    expect(await result).toEqual({ ok: true, message: 'purged: 1' })
  })

  it('never sends a destructive verb when authentication is rejected', async () => {
    const { purgeInbox } = await import('../inbox')
    const result = purgeInbox(PUBKEY, 'nsec'); await attesa()
    await deliver(['AUTH', 'challenge']); await deliver(['OK', 'f'.repeat(64), false, 'auth-failed'])
    expect(await result).toEqual({ ok: false, message: 'auth-failed' })
    expect(ultima!.inviati.some(msg => msg.includes('PURGE'))).toBe(false)
  })

  it('an identity switch during decryption cancels cleanup before any PURGE', async () => {
    let release!: (rumor: object) => void
    unwrap.mockImplementation(() => new Promise(resolve => { release = resolve }))
    const { purgeInbox } = await import('../inbox')
    const result = purgeInbox(PUBKEY, 'nsec'); await attesa(); await authenticate()
    const pending = ultima!.onmessage!({ data: JSON.stringify(['CLEANUP_SCAN', { events: [event()], cursor: 'd'.repeat(64), done: true }]) })
    await attesa()
    const { useAuthStore } = await import('../../../store/authStore')
    useAuthStore.setState({ publicKey: FRIEND })
    release({ senderPubkey: STRANGER }); await pending
    expect(await result).toEqual({ ok: false, message: 'identity-changed' })
    expect(ultima!.inviati.some(msg => msg.includes('PURGE'))).toBe(false)
  })

  it('all scope for confirmed account deletion still enumerates exact IDs', async () => {
    const { purgeInbox } = await import('../inbox')
    const own = event(), friend = event()
    const result = purgeInbox(PUBKEY, 'nsec', 8000, 'all'); await attesa(); await authenticate()
    await deliver(['CLEANUP_SCAN', { events: [own, friend], cursor: 'd'.repeat(64), done: true }])
    expect(JSON.parse(ultima!.inviati[ultima!.inviati.length - 1]!)).toEqual(['PURGE', [own.id, friend.id]])
    expect(unwrap).not.toHaveBeenCalled()
    await deliver(['OK', 'purge', true, 'purged: 2'])
    expect(await result).toEqual({ ok: true, message: 'purged: 2' })
  })

  it('uses stable pagination and totals deletions from multiple pages', async () => {
    unwrap.mockResolvedValue({ senderPubkey: STRANGER })
    const { purgeInbox } = await import('../inbox')
    const result = purgeInbox(PUBKEY, 'nsec'); await attesa(); await authenticate()
    await deliver(['CLEANUP_SCAN', { events: [event()], cursor: 'd'.repeat(64), done: false }])
    await deliver(['OK', 'purge', true, 'purged: 1'])
    expect(JSON.parse(ultima!.inviati[ultima!.inviati.length - 1]!)).toEqual(['CLEANUP_SCAN', 'd'.repeat(64)])
    await deliver(['CLEANUP_SCAN', { events: [], cursor: 'd'.repeat(64), done: true }])
    expect(await result).toEqual({ ok: true, message: 'purged: 1' })
  })
})

describe('authenticated budget contract', () => {
  it('fetches budget only after AUTH and records full warning', async () => {
    const { fetchInboxBudget } = await import('../inbox')
    const result = fetchInboxBudget(PUBKEY, 'nsec'); await attesa(); await authenticate()
    expect(JSON.parse(ultima!.inviati[ultima!.inviati.length - 1]!)).toEqual(['BUDGET'])
    await deliver(['BUDGET', { used: 1024, budget: 67108864, evicted: 7, full: true }])
    expect(await result).toEqual({ used: 1024, budget: 67108864, evicted: 7 })
    const { useInboxStatusStore } = await import('../../../store/inboxStatusStore')
    expect(useInboxStatusStore.getState().full[PUBKEY]).toBe(true)
  })

  it('missing host is an explicit failure and opens no socket', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore'); useSettingsStore.setState({ inboxHost: '' })
    const { purgeInbox, fetchInboxBudget } = await import('../inbox')
    expect(await purgeInbox(PUBKEY, 'nsec')).toEqual({ ok: false, message: 'no-host' })
    expect(await fetchInboxBudget(PUBKEY, 'nsec')).toBeNull()
    expect(ultima).toBeNull()
  })
})
