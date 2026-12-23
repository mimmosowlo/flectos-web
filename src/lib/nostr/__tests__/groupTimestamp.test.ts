import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../crypto/encryptedStorage', () => ({
  createEncryptedStorage: () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
  hasUnreadableBlob: () => false,
}))
import { nextGroupTimestamp } from '../groupTimestamp'
import { useReplaceableSyncStore } from '../../../store/replaceableSyncStore'
import { RUMOR_FUTURE_TOLERANCE_SEC } from '../nip17'

const NOW = 1_000_000
beforeEach(() => useReplaceableSyncStore.setState({ applied: {}, issued: {} }))

describe('timestamp monotono delle modifiche di gruppo', () => {
  it('due azioni locali nello stesso secondo ricevono timestamp distinti', () => {
    expect(nextGroupTimestamp('same-second', 39101, 'owner', NOW)).toBe(NOW)
    expect(nextGroupTimestamp('same-second', 39101, 'owner', NOW)).toBe(NOW + 1)
  })
  it('supera la baseline locale anche se il clock è leggermente indietro', () => {
    useReplaceableSyncStore.setState({ applied: { 'baseline:39101': NOW + 20 } })
    expect(nextGroupTimestamp('baseline', 39101, 'owner', NOW)).toBe(NOW + 21)
  })
  it('separa gruppi, identità e le due timeline metadata e roster', () => {
    expect(nextGroupTimestamp('separate', 39101, 'a', NOW)).toBe(NOW)
    expect(nextGroupTimestamp('separate', 39101, 'a', NOW)).toBe(NOW + 1)
    expect(nextGroupTimestamp('separate', 39101, 'b', NOW)).toBe(NOW)
    expect(nextGroupTimestamp('separate', 39100, 'a', NOW)).toBe(NOW)
    expect(nextGroupTimestamp('another', 39101, 'a', NOW)).toBe(NOW)
  })
  it('non genera date che il ricevente riporterebbe a ora col clamp', () => {
    useReplaceableSyncStore.setState({ applied: { 'future:39101': NOW + RUMOR_FUTURE_TOLERANCE_SEC } })
    expect(() => nextGroupTimestamp('future', 39101, 'owner', NOW)).toThrow()
  })
})
