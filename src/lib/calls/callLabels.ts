import type { CallRecord } from './callHistory'
import type { TranslationKey } from '../../i18n'

/** Formatta la durata in secondi come `m:ss` (clamp >= 0). */
export function formatCallDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** True solo per le chiamate perse in entrata (meritano rilievo rosso e badge non lette). */
export function isIncomingMissedCall(call: Pick<CallRecord, 'direction' | 'outcome'>): boolean {
  return call.direction === 'in' && call.outcome === 'missed'
}

/** Etichetta localizzata di una chiamata, condivisa tra bolla in chat, lista Chat e tab Chiamate. */
export function formatCallLabel(
  call: Pick<CallRecord, 'direction' | 'outcome' | 'media' | 'durationSec'>,
  translate: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  const kind = translate(call.media === 'video' ? 'calls.kind.video' : 'calls.kind.call')
  switch (call.outcome) {
    case 'answered':
      return translate(
        call.direction === 'out' ? 'calls.history.answeredOut' : 'calls.history.answeredIn',
        {
          kind,
          duration: formatCallDuration(call.durationSec),
        },
      )
    case 'missed':
      return translate(
        call.direction === 'in' ? 'calls.history.missedIn' : 'calls.history.missedOut',
        { kind },
      )
    case 'declined':
      return translate(
        call.direction === 'in' ? 'calls.history.declinedIn' : 'calls.history.declinedOut',
        { kind },
      )
    case 'cancelled':
      return translate('calls.history.cancelled', { kind })
    case 'failed':
      return translate('calls.history.failed', { kind })
  }
}
