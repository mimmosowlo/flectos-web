// §5 del piano: le metriche UX che si leggono dal SERVER.
//
// Il client raccoglie in locale (`src/lib/metriche/raccolta.ts`) e non spedisce
// niente, perché la pagina dichiara che non c'è analytics nemmeno first-party.
// Le metriche di questa metà sono diverse: riguardano cose che il server vede
// per forza — i 429 che emette, i push che manda — e quindi si leggono dai SUOI
// log, senza chiedere niente al dispositivo di nessuno.
//
// Una riga, un evento, JSON dopo un prefisso fisso. Il prefisso serve a
// separare queste righe da tutto il resto in `wrangler tail` o nei log delle
// Pages: senza, «quanti 429 ha preso la reserve ieri» è una ricerca a occhio.
//
// Cosa NON si scrive, di proposito: nessuna pubkey, nessun IP, nessun
// identificatore del soggetto. Chi legge questi numeri deve poter contare gli
// eventi, non sapere chi li ha prodotti — ed è la differenza fra una metrica e
// una sorveglianza. (La granularità per-soggetto si può avere dal database, se
// e quando serve: qui no.)
import type { Env } from './db'

/** I campi ammessi: scalari, niente oggetti annidati. Il log resta una riga. */
export type CampiMetrica = Record<string, string | number | boolean | null | undefined>

/**
 * Emette una riga di metrica. Non lancia mai e non restituisce niente: una
 * metrica non deve poter rompere il percorso che sta misurando (né un invio,
 * né un pagamento).
 */
export function logMetrica(evt: string, campi: CampiMetrica = {}): void {
  try {
    console.log(`[metric] ${JSON.stringify({ evt, ...campi })}`)
  } catch {
    // Un campo non serializzabile non è un motivo per far fallire la richiesta.
  }
}

export type { Env }
