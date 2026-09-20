import { Trans } from '../../i18n/Trans'
import type { ReactNode } from 'react'

/**
 * La presa d'atto che precede un acquisto.
 *
 * ── Perché esiste ───────────────────────────────────────────────────────────
 *
 * Chi compra a distanza ha quattordici giorni per ripensarci (art. 52 Cod.
 * Cons.). Il contenuto digitale consegnato SUBITO è l'eccezione — art. 59(1)(o)
 * — ma l'eccezione non è automatica: vale solo se l'utente ha chiesto
 * espressamente l'esecuzione immediata E ha riconosciuto che così perde il
 * recesso. Sono due dichiarazioni, e devono essere sue, prima del pagamento.
 *
 * Senza, l'informativa che dice «senza rimborso» non descrive la realtà: il
 * recesso esisterebbe comunque, e non averlo nemmeno nominato lo estende da
 * quattordici giorni a dodici mesi.
 *
 * ── Perché una spunta e non una riga di testo ───────────────────────────────
 *
 * Una nota sotto il pulsante sarebbe informazione, non consenso: la legge
 * chiede una dichiarazione dell'utente, e una dichiarazione ha bisogno di un
 * atto. La spunta parte SPENTA e blocca l'acquisto finché non la si mette —
 * pre-spuntarla la trasformerebbe di nuovo in una nota, con l'aggravante di
 * sembrare una scelta.
 *
 * ── Perché è un componente solo ─────────────────────────────────────────────
 *
 * I flussi d'acquisto sono quattro (inbox, spazio, chiamate, NIP-05). Quattro
 * copie della stessa frase divergono alla prima revisione, e una versione
 * vecchia di un testo legale è peggio che non averlo: continua a sembrare
 * valida.
 */
export function RinunciaRecesso({
  accettata,
  onChange,
  id,
}: {
  accettata: boolean
  onChange: (v: boolean) => void
  /** Distingue le etichette quando due modali convivono nella stessa pagina. */
  id: string
}) {
  return (
    <label
      htmlFor={id}
      className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 dark:border-amoled-border
        text-[11px] leading-relaxed text-gray-500 dark:text-gray-400 cursor-pointer
        hover:border-gray-300 dark:hover:border-amoled-muted transition-colors"
    >
      <input
        id={id}
        type="checkbox"
        checked={accettata}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 shrink-0 w-4 h-4 accent-primary dark:accent-purple-500"
      />
      <span>
        <Trans k="acquisto.rinuncia" code={Forte} />
      </span>
    </label>
  )
}

function Forte({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-gray-700 dark:text-gray-300">{children}</strong>
}
