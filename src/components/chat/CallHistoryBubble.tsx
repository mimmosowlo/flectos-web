import { Icon } from '../ui/Icon'
import type { CallRecord } from '../../lib/calls/callHistory'

// Riga di chiamata in linea nella conversazione. Stile "messaggio di sistema"
// centrato, non una bolla: una chiamata non è un messaggio, e mescolarla alle
// bolle renderebbe la cronologia più difficile da leggere.

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function label(call: CallRecord): string {
  const tipo = call.media === 'video' ? 'Videochiamata' : 'Chiamata'
  switch (call.outcome) {
    case 'answered':
      return `${tipo} ${call.direction === 'out' ? 'in uscita' : 'in entrata'} · ${formatDuration(call.durationSec)}`
    case 'missed':
      return call.direction === 'in' ? `${tipo} persa` : `${tipo} senza risposta`
    case 'declined':
      return call.direction === 'in' ? `${tipo} rifiutata` : `${tipo} rifiutata dal destinatario`
    case 'cancelled':
      return `${tipo} annullata`
    case 'failed':
      return `${tipo} non riuscita`
  }
}

/**
 * Cosa dire davvero dello scudo.
 *
 * `relayUsed` significa solo "il media è passato dal TURN". Non implica affatto
 * che l'indirizzo sia rimasto nascosto: con politica `all` i candidate diretti
 * partono comunque durante la negoziazione, e se poi ICE sceglie la coppia relay
 * il traffico è instradato ma l'indirizzo è uscito da un pezzo. Questo tooltip
 * affermava il contrario in tutti i casi — l'ultima copia rimasta di una bugia
 * già tolta dal resto della UI.
 */
function titoloRelay(call: CallRecord): string {
  if (call.addressExposed === undefined) {
    // Record salvato prima che si registrasse l'esposizione: non si sa, e non
    // sapere non autorizza a rassicurare.
    return 'Instradata via TURN'
  }
  return call.addressExposed
    ? 'Instradata via TURN, ma il tuo indirizzo era già stato condiviso con il contatto'
    : 'Instradata via TURN: il tuo indirizzo non è mai stato rivelato al contatto'
}

export function CallHistoryBubble({ call }: { call: CallRecord }) {
  // Solo le perse hanno rilievo cromatico: sono le uniche su cui l'utente
  // potrebbe voler agire. Le altre restano informazione di sfondo.
  const persa = call.outcome === 'missed' && call.direction === 'in'
  const ora = new Date(call.startedAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="flex justify-center my-2">
      <div
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs ${
          persa
            ? 'bg-red-500/10 text-red-600 dark:text-red-400'
            : 'bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400'
        }`}
      >
        <Icon name={call.media === 'video' ? 'video' : 'phone'} className="w-3.5 h-3.5 shrink-0" />
        <span>{label(call)}</span>
        {call.relayUsed && (
          <span title={titoloRelay(call)}>
            <Icon name="shield" className="w-3.5 h-3.5 shrink-0 opacity-70" />
          </span>
        )}
        <span className="opacity-60">{ora}</span>
      </div>
    </div>
  )
}
