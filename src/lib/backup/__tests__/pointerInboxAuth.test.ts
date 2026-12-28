import { describe, it, expect, beforeEach, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const inboxHost = 'wss://inbox.flectos.com'
const inboxUrl = `${inboxHost}/${pubkey}`

const mockPoolPublish = vi.fn()
const mockPoolClose = vi.fn()
const mockHasActiveInbox = vi.fn((_pk: string) => true)
const mockPublishEventToInbox = vi.fn(async (_pk: string, _method: string, _ev: Event) => true)
const mockGetAllCalls = vi.fn(async () => [
  {
    callId: 'c1',
    peerPubkey: 'b'.repeat(64),
    direction: 'outgoing' as const,
    kind: 'audio' as const,
    outcome: 'completed' as const,
    startedAt: 1700000000,
    durationSec: 12,
  },
])

vi.mock('nostr-tools', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nostr-tools')>()
  return {
    ...actual,
    SimplePool: class {
      publish(relays: string[], ev: Event) {
        return mockPoolPublish(relays, ev)
      }
      close(relays: string[]) {
        mockPoolClose(relays)
      }
    },
  }
})

vi.mock('../../nostr/inbox', () => ({
  inboxRelayUrl: (pk: string) => `${inboxHost}/${pk}`,
  hasActiveInbox: (pk: string) => mockHasActiveInbox(pk),
  publishEventToInbox: (pk: string, method: string, ev: Event) => mockPublishEventToInbox(pk, method, ev),
}))

vi.mock('../../nostr/nip51Mute', () => ({
  signEventAny: vi.fn(async (tmpl: EventTemplate) => finalizeEvent(tmpl, sk) as Event),
  encryptSelf: vi.fn(async () => 'encrypted-payload'),
  decryptSelf: vi.fn(async () => ''),
}))

vi.mock('../../db/database', () => ({
  getAllCalls: () => mockGetAllCalls(),
  mergeCallRecords: vi.fn(async () => {}),
  deleteCallsOlderThan: vi.fn(async () => {}),
}))

const { publishBackupPointer } = await import('../pointer')
const { configureCallHistorySync, schedulePushCallHistory } = await import('../../calls/callHistorySync')
const { useRelayStore } = await import('../../../store/relayStore')

const samplePointer = {
  sha256: 'a'.repeat(64),
  server: 'https://flectos.com/blossom',
  size: 100,
  createdAt: 1700000000,
  dbVersion: 3,
  formatVersion: 2,
}

beforeEach(() => {
  mockPoolPublish.mockReset()
  mockPoolClose.mockReset()
  mockHasActiveInbox.mockReset().mockReturnValue(true)
  mockPublishEventToInbox.mockReset().mockResolvedValue(true)
  useRelayStore.setState({ relays: ['wss://relay.example'] })
  configureCallHistorySync(null)
})

describe('authenticated inbox routing for owner-signed kind:30078 [SEC-21]', () => {
  it('routes backup pointer inbox writes through publishEventToInbox and excludes inbox from SimplePool', async () => {
    mockPoolPublish.mockReturnValue([Promise.resolve('')])
    await publishBackupPointer(pubkey, samplePointer, 'nsec')

    expect(mockPoolPublish).toHaveBeenCalledTimes(1)
    const [relays, signed] = mockPoolPublish.mock.calls[0] as [string[], Event]
    expect(relays.some((r) => r.toLowerCase() === inboxUrl.toLowerCase())).toBe(false)
    expect(relays).toContain('wss://relay.example')
    expect(mockPublishEventToInbox).toHaveBeenCalledWith(pubkey, 'nsec', signed)
  })

  it('succeeds when public relays fail but authenticated inbox accepts backup pointer', async () => {
    mockPoolPublish.mockReturnValue([Promise.reject(new Error('offline'))])
    mockPublishEventToInbox.mockResolvedValue(true)

    await expect(publishBackupPointer(pubkey, samplePointer, 'nsec')).resolves.toBeUndefined()
  })

  it('throws when both public relays and authenticated inbox reject backup pointer', async () => {
    mockPoolPublish.mockReturnValue([Promise.reject(new Error('offline'))])
    mockPublishEventToInbox.mockResolvedValue(false)

    await expect(publishBackupPointer(pubkey, samplePointer, 'nsec')).rejects.toThrow()
  })

  it('routes call history sync inbox writes through publishEventToInbox and excludes inbox from SimplePool', async () => {
    mockPoolPublish.mockReturnValue([Promise.resolve('')])
    configureCallHistorySync({ selfPubkey: pubkey, loginMethod: 'nsec' })

    schedulePushCallHistory(1)
    await new Promise((r) => setTimeout(r, 40))

    expect(mockPoolPublish).toHaveBeenCalledTimes(1)
    const [relays, signed] = mockPoolPublish.mock.calls[0] as [string[], Event]
    expect(relays.some((r) => r.toLowerCase() === inboxUrl.toLowerCase())).toBe(false)
    expect(relays).toContain('wss://relay.example')
    expect(mockPublishEventToInbox).toHaveBeenCalledWith(pubkey, 'nsec', signed)
  })
})
