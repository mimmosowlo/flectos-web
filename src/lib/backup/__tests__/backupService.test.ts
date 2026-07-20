// Il cleanup del blob vecchio deve scattare solo su cambio hash: cancellarlo su
// un ri-backup identico (stesso hash) distruggerebbe l'unico blob appena confermato.
import { describe, it, expect } from 'vitest'
import { shouldCleanupOldBlob } from '../backupService'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

describe('shouldCleanupOldBlob', () => {
  it('nessun hash vecchio -> no cleanup', () => {
    expect(shouldCleanupOldBlob(null, A)).toBe(false)
    expect(shouldCleanupOldBlob(undefined, A)).toBe(false)
  })
  it('hash diverso -> cleanup', () => {
    expect(shouldCleanupOldBlob(A, B)).toBe(true)
  })
  it('stesso hash (ri-backup identico) -> NO cleanup', () => {
    expect(shouldCleanupOldBlob(A, A)).toBe(false)
    expect(shouldCleanupOldBlob(A.toUpperCase(), A)).toBe(false)
  })
})
