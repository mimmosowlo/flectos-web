// Auto-trigger del backup (Fase 2). Backup automatico quando: opt-in attivo,
// chiave presente, ABBASTANZA modifiche E abbastanza tempo dall'ultimo backup - 
// entrambe le condizioni, per non caricare troppo spesso. Debounce contro run
// concorrenti. Spec: design interno Fase 2 (backup & sync) §5.

import { useBackupStore } from '../../store/backupStore'
import { useAuthStore } from '../../store/authStore'
import { driveKeyAvailable } from '../drive/driveDbKey'
import { doBackup } from './backupService'

export const AUTO_INTERVAL_SEC = 6 * 60 * 60 // non più di ~1 auto-backup ogni 6h
export const AUTO_CHANGE_THRESHOLD = 20 // servono ≥20 modifiche accumulate

export interface AutoBackupInputs {
  enabled: boolean
  hasKey: boolean
  now: number
  lastBackupAt: number
  changesSinceBackup: number
  intervalSec?: number
  threshold?: number
}

/**
 * Decide se far partire un auto-backup ADESSO. PURO. Richiede TUTTE: opt-in on,
 * chiave presente, modifiche ≥ soglia, e tempo trascorso ≥ intervallo.
 */
export function shouldAutoBackup(a: AutoBackupInputs): boolean {
  if (!a.enabled || !a.hasKey) return false
  const interval = a.intervalSec ?? AUTO_INTERVAL_SEC
  const threshold = a.threshold ?? AUTO_CHANGE_THRESHOLD
  if (a.changesSinceBackup < threshold) return false
  if (a.now - a.lastBackupAt < interval) return false
  return true
}

/** Segnala una modifica al DB (nuovo messaggio ecc.) per l'identità corrente. */
export function notifyDbChanged(): void {
  const pubkey = useAuthStore.getState().publicKey
  if (pubkey) useBackupStore.getState().markChange(pubkey)
}

// Guardia contro backup concorrenti (l'auto e il manuale non devono sovrapporsi).
let running = false

/**
 * Valuta le condizioni e, se soddisfatte, esegue un auto-backup. Da chiamare
 * opportunisticamente (app focus, dopo sync relay), non a timer aggressivo.
 * Fire-and-forget: gli errori non devono disturbare l'uso.
 */
export async function maybeAutoBackup(): Promise<void> {
  if (running) return
  const { publicKey } = useAuthStore.getState()
  if (!publicKey) return

  const { autoEnabled, progressFor, markBackupDone } = useBackupStore.getState()
  const p = progressFor(publicKey)
  const decision = shouldAutoBackup({
    enabled: autoEnabled,
    hasKey: driveKeyAvailable(),
    now: Math.floor(Date.now() / 1000),
    lastBackupAt: p.lastBackupAt,
    changesSinceBackup: p.changesSinceBackup,
  })
  if (!decision) return

  running = true
  try {
    await doBackup()
    markBackupDone(publicKey, Math.floor(Date.now() / 1000))
  } catch (e) {
    console.debug('[backup] auto-backup fallito (riproverà):', e)
  } finally {
    running = false
  }
}
