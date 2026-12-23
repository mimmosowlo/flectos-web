import { describe, it, expect } from 'vitest'
import { firstUnreadFromLastSent, unreadCountFromLastSent } from '../unread'

const own = { isOwn: true }
const recv = { isOwn: false }

describe('firstUnreadFromLastSent', () => {
  it('confine subito dopo l\'ultimo inviato', () => {
    expect(firstUnreadFromLastSent([own, recv, recv], 0)).toBe(1)
  })

  it('più inviati sparsi → dopo l\'ULTIMO inviato', () => {
    expect(firstUnreadFromLastSent([own, recv, own, recv, recv], 0)).toBe(3)
  })

  it('il tuo inviato è l\'ultimo → nessun non-letto (-1)', () => {
    expect(firstUnreadFromLastSent([recv, own], 5)).toBe(-1)
  })

  it('mai inviato → fallback al conteggio tracciato', () => {
    expect(firstUnreadFromLastSent([recv, recv, recv], 2)).toBe(1)
    expect(firstUnreadFromLastSent([recv, recv, recv], 0)).toBe(-1)
    expect(firstUnreadFromLastSent([recv, recv], 10)).toBe(0) // clamp a 0
  })

  it('lista vuota → -1', () => {
    expect(firstUnreadFromLastSent([], 0)).toBe(-1)
    expect(firstUnreadFromLastSent([], 3)).toBe(-1)
  })
})

describe('unreadCountFromLastSent', () => {
  it('conta i ricevuti dopo l\'ultimo inviato', () => {
    expect(unreadCountFromLastSent([own, recv, recv])).toBe(2)
  })

  it('più inviati sparsi → conta solo dopo l\'ULTIMO inviato', () => {
    expect(unreadCountFromLastSent([own, recv, own, recv, recv])).toBe(2)
  })

  it('il tuo inviato è l\'ultimo → 0', () => {
    expect(unreadCountFromLastSent([recv, recv, own])).toBe(0)
  })

  it('mai inviato → tutti i ricevuti sono non letti', () => {
    expect(unreadCountFromLastSent([recv, recv, recv])).toBe(3)
  })

  it('lista vuota → 0', () => {
    expect(unreadCountFromLastSent([])).toBe(0)
  })

  it('coerente col separatore: count = totale − indice', () => {
    const msgs = [own, recv, own, recv, recv]
    const idx = firstUnreadFromLastSent(msgs, 0)
    expect(msgs.length - idx).toBe(unreadCountFromLastSent(msgs))
  })
})
