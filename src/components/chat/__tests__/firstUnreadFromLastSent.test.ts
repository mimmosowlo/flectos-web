// Confine "non letti" basato sull'ultimo messaggio INVIATO: tutto ciò che arriva
// dopo è non letto; la chat si apre lì. Fallback al conteggio tracciato se non hai
// mai inviato.
import { describe, it, expect } from 'vitest'
import { firstUnreadFromLastSent } from '../ChatWindow'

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
