import { Icon } from '../ui/Icon'
import type { CallRecord } from '../../lib/calls/callHistory'
import { t, useTranslation } from '../../i18n'

// Riga di chiamata in linea nella conversazione. Stile "messaggio di sistema"
// centrato, non una bolla: una chiamata non è un messaggio, e mescolarla alle
// bolle renderebbe la cronologia più difficile da leggere.

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function label(call: CallRecord): string {
  const kind = call.media === 'video' ? t('calls.kind.video') : t('calls.kind.call')
  switch (call.outcome) {
    case 'answered':
      return t(call.direction === 'out' ? 'calls.history.answeredOut' : 'calls.history.answeredIn', {
        kind,
        duration: formatDuration(call.durationSec),
      })
    case 'missed':
      return t(call.direction === 'in' ? 'calls.history.missedIn' : 'calls.history.missedOut', { kind })
    case 'declined':
      return t(call.direction === 'in' ? 'calls.history.declinedIn' : 'calls.history.declinedOut', { kind })
    case 'cancelled':
      return t('calls.history.cancelled', { kind })
    case 'failed':
      return t('calls.history.failed', { kind })
  }
}

/**
 * Cosa dire davvero dello scudo.
 *
 * `relayUsed` significa solo "il media è passato dal TURN". Non implica affatto
 * che l'indirizzo sia rimasto nascosto: con politica `all` i candidate diretti
 * partono comunque durante la negoziazione, e se poi ICE sceglie la coppia relay
 * il traffico è instradato ma l'indirizzo è uscito da un pezzo. Questo tooltip
 * affermava il contrario in tutti i casi, l'ultima copia rimasta di una bugia
 * già tolta dal resto della UI.
 */
function titoloRelay(call: CallRecord): string {
  if (call.addressExposed === undefined) {
    // Record salvato prima che si registrasse l'esposizione: non si sa, e non
    // sapere non autorizza a rassicurare.
    return t('calls.history.relayUnknown')
  }
  return call.addressExposed
    ? t('calls.history.relayExposed')
    : t('calls.history.relayHidden')
}

export function CallHistoryBubble({ call, onCallBack }: { call: CallRecord; onCallBack?: () => void }) {
  // `locale` serve solo per l'ora, ma è anche ciò che iscrive il componente al
  // cambio di lingua: senza, le etichette composte da `label()` — che usa il
  // `t()` di modulo — non si aggiornerebbero.
  const { locale } = useTranslation()
  // Solo le perse hanno rilievo cromatico: sono le uniche su cui l'utente
  // potrebbe voler agire. Le altre restano informazione di sfondo.
  const persa = call.outcome === 'missed' && call.direction === 'in'
  const ora = new Date(call.startedAt * 1000).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  })

  const pillClasses = `inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs ${
    persa
      ? 'bg-red-500/10 text-red-600 dark:text-red-400'
      : 'bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400'
  }`

  const content = (
    <>
      <Icon name={call.media === 'video' ? 'video' : 'phone'} className="w-3.5 h-3.5 shrink-0" />
      <span>{label(call)}</span>
      {call.relayUsed && (
        <span title={titoloRelay(call)}>
          <Icon name="shield" className="w-3.5 h-3.5 shrink-0 opacity-70" />
        </span>
      )}
      <span className="opacity-60">{ora}</span>
    </>
  )

  return (
    <div className="flex justify-center my-2">
      {onCallBack ? (
        <button
          type="button"
          onClick={onCallBack}
          title={t('calls.history.callBack')}
          aria-label={`${label(call)} — ${t('calls.history.callBack')}`}
          className={`${pillClasses} transition-opacity hover:opacity-80 active:opacity-70 cursor-pointer`}
        >
          {content}
        </button>
      ) : (
        <div className={pillClasses}>{content}</div>
      )}
    </div>
  )
}
