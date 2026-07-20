// L'auto-backup deve scattare solo con TUTTE le condizioni: opt-in, chiave,
// modifiche >= soglia E tempo >= intervallo. Un errore qui = backup troppo
// frequenti (spreco quota/banda) o mai (utente non protetto). Funzione pura.
import { describe, it, expect } from 'vitest'
import { shouldAutoBackup, AUTO_INTERVAL_SEC, AUTO_CHANGE_THRESHOLD } from '../autoBackup'

const base = {
  enabled: true,
  hasKey: true,
  now: 1_000_000_000,
  lastBackupAt: 1_000_000_000 - AUTO_INTERVAL_SEC - 1, // intervallo superato
  changesSinceBackup: AUTO_CHANGE_THRESHOLD, // soglia raggiunta
}

describe('shouldAutoBackup', () => {
  it('tutte le condizioni -> true', () => {
    expect(shouldAutoBackup(base)).toBe(true)
  })
  it('opt-in off -> false', () => {
    expect(shouldAutoBackup({ ...base, enabled: false })).toBe(false)
  })
  it('chiave assente -> false', () => {
    expect(shouldAutoBackup({ ...base, hasKey: false })).toBe(false)
  })
  it('poche modifiche -> false', () => {
    expect(shouldAutoBackup({ ...base, changesSinceBackup: AUTO_CHANGE_THRESHOLD - 1 })).toBe(false)
  })
  it('intervallo non ancora trascorso -> false (anche con molte modifiche)', () => {
    expect(shouldAutoBackup({ ...base, lastBackupAt: base.now - 60, changesSinceBackup: 9999 })).toBe(false)
  })
  it('mai fatto backup (lastBackupAt=0) + soglia -> true', () => {
    expect(shouldAutoBackup({ ...base, lastBackupAt: 0 })).toBe(true)
  })
  it('override interval/threshold', () => {
    expect(shouldAutoBackup({ ...base, changesSinceBackup: 2, lastBackupAt: base.now - 10, intervalSec: 5, threshold: 2 })).toBe(true)
  })
})
