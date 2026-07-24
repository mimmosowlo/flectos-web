// relayStatusStore: stato di connessione per relay. `remove` serve a pulire lo
// stato dell'inbox quando la sottoscrizione si ferma (niente voci stantie).
import { describe, it, expect, beforeEach } from 'vitest'
import { useRelayStatusStore } from '../relayStatusStore'

beforeEach(() => useRelayStatusStore.getState().clearAll())

describe('relayStatusStore', () => {
  it('setStatus imposta e aggiorna', () => {
    const { setStatus } = useRelayStatusStore.getState()
    setStatus('wss://a', 'connecting')
    expect(useRelayStatusStore.getState().statuses['wss://a']).toBe('connecting')
    setStatus('wss://a', 'connected')
    expect(useRelayStatusStore.getState().statuses['wss://a']).toBe('connected')
  })

  it('remove elimina solo la chiave indicata', () => {
    const { setStatus, remove } = useRelayStatusStore.getState()
    setStatus('wss://a', 'connected')
    setStatus('wss://b', 'error')
    remove('wss://a')
    const st = useRelayStatusStore.getState().statuses
    expect('wss://a' in st).toBe(false)
    expect(st['wss://b']).toBe('error')
  })

  it('remove di una chiave assente non cambia lo stato (stesso riferimento)', () => {
    const before = useRelayStatusStore.getState().statuses
    useRelayStatusStore.getState().remove('wss://ghost')
    expect(useRelayStatusStore.getState().statuses).toBe(before)
  })
})
