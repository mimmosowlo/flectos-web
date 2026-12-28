import { describe, it, expect, beforeEach, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const inboxHost = 'wss://inbox.flectos.com'
const inboxUrl = `${inboxHost}/${pubkey}`

const mockSignEventAny = vi.fn(async (tmpl: EventTemplate) => finalizeEvent(tmpl, sk) as Event)

let instances: FakeWS[] = []
let autoBehavior: (ws: FakeWS, raw: string) => void = () => {}

class FakeWS {
  static OPEN = 1
  readyState = 1
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  sent: string[] = []
  closed = false

  constructor(public url: string) {
    instances.push(this)
    queueMicrotask(() => {
      if (!this.closed) {
        this.onmessage?.({ data: JSON.stringify(['AUTH', 'challenge-1']) })
      }
    })
  }

  send(data: string) {
    this.sent.push(data)
    autoBehavior(this, data)
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
    this.onclose?.()
  }
}

vi.stubGlobal('WebSocket', FakeWS as unknown as typeof WebSocket)

vi.mock('../nip51Mute', () => ({
  signEventAny: mockSignEventAny,
}))

const sampleEvent = finalizeEvent(
  { kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'flectos/calls']], content: 'enc' },
  sk,
) as Event

describe('publishEventToInbox [SEC-21]', () => {
  beforeEach(async () => {
    instances = []
    autoBehavior = () => {}
    mockSignEventAny.mockClear()
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost, dmRelayExtras: [inboxUrl] })
  })

  it('returns false without opening WebSocket or signing when inbox is inactive', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ dmRelayExtras: [] })
    const { publishEventToInbox, hasActiveInbox } = await import('../inbox')

    expect(hasActiveInbox(pubkey)).toBe(false)
    expect(await publishEventToInbox(pubkey, 'nsec', sampleEvent)).toBe(false)
    expect(instances).toHaveLength(0)
    expect(mockSignEventAny).not.toHaveBeenCalled()
  })

  it('authenticates via NIP-42 before sending EVENT and waits for matching OK', async () => {
    const order: string[] = []
    let authEventId = ''
    autoBehavior = (ws, raw) => {
      const msg = JSON.parse(raw) as [string, Event]
      order.push(msg[0])
      if (msg[0] === 'AUTH') {
        authEventId = msg[1].id
        expect(msg[1].kind).toBe(22242)
        expect(msg[1].tags).toContainEqual(['relay', inboxUrl])
        expect(msg[1].tags).toContainEqual(['challenge', 'challenge-1'])
        queueMicrotask(() => {
          // Stray OK for another id must not unlock publishing.
          ws.onmessage?.({ data: JSON.stringify(['OK', 'other-id', true, '']) })
          ws.onmessage?.({ data: JSON.stringify(['OK', authEventId, true, '']) })
        })
      } else if (msg[0] === 'EVENT') {
        expect(msg[1].id).toBe(sampleEvent.id)
        queueMicrotask(() => {
          ws.onmessage?.({ data: JSON.stringify(['OK', sampleEvent.id, true, '']) })
        })
      }
    }
    const { publishEventToInbox } = await import('../inbox')

    const ok = await publishEventToInbox(pubkey, 'nsec', sampleEvent, 1000)
    expect(ok).toBe(true)
    expect(instances).toHaveLength(1)
    expect(instances[0].url).toBe(inboxUrl)
    expect(order).toEqual(['AUTH', 'EVENT'])
  })

  it('fails fast and never sends EVENT when NIP-42 AUTH is rejected', async () => {
    const order: string[] = []
    autoBehavior = (ws, raw) => {
      const msg = JSON.parse(raw) as [string, Event]
      order.push(msg[0])
      if (msg[0] === 'AUTH') {
        queueMicrotask(() => {
          ws.onmessage?.({ data: JSON.stringify(['OK', msg[1].id, false, 'auth-failed']) })
        })
      }
    }
    const { publishEventToInbox } = await import('../inbox')

    const ok = await publishEventToInbox(pubkey, 'nsec', sampleEvent, 5000)
    expect(ok).toBe(false)
    expect(order).toEqual(['AUTH'])
    expect(instances[0].closed).toBe(true)
  })

  it('returns false when the inbox rejects the EVENT after AUTH succeeds', async () => {
    autoBehavior = (ws, raw) => {
      const msg = JSON.parse(raw) as [string, Event]
      if (msg[0] === 'AUTH') {
        queueMicrotask(() => {
          ws.onmessage?.({ data: JSON.stringify(['OK', msg[1].id, true, '']) })
        })
      } else if (msg[0] === 'EVENT') {
        queueMicrotask(() => {
          ws.onmessage?.({ data: JSON.stringify(['OK', sampleEvent.id, false, 'restricted']) })
        })
      }
    }
    const { publishEventToInbox } = await import('../inbox')

    expect(await publishEventToInbox(pubkey, 'nsec', sampleEvent, 1000)).toBe(false)
  })
})
