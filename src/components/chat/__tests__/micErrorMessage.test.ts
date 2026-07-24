// Mappatura degli errori microfono in messaggi utente (prima erano solo
// console.error → il tap sul mic non dava alcun feedback su browser non supportati
// o con permesso negato).
import { describe, it, expect } from 'vitest'
import { micErrorMessage } from '../VoiceRecorder'

describe('micErrorMessage', () => {
  it('permesso negato', () => {
    expect(micErrorMessage({ name: 'NotAllowedError' })).toMatch(/permesso/i)
    expect(micErrorMessage({ name: 'SecurityError' })).toMatch(/permesso/i)
  })
  it('nessun microfono', () => {
    expect(micErrorMessage({ name: 'NotFoundError' })).toMatch(/microfono/i)
    expect(micErrorMessage({ name: 'OverconstrainedError' })).toMatch(/microfono/i)
  })
  it('microfono occupato', () => {
    expect(micErrorMessage({ name: 'NotReadableError' })).toMatch(/occupato/i)
  })
  it('fallback per errori sconosciuti / TypeError', () => {
    expect(micErrorMessage(new TypeError('x'))).toMatch(/registrazione/i)
    expect(micErrorMessage(undefined)).toMatch(/registrazione/i)
    expect(micErrorMessage('boom')).toMatch(/registrazione/i)
  })
})
