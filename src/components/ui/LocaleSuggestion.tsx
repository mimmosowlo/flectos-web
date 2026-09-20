// Avviso «questa pagina è disponibile anche in <lingua>».
//
// Serve a risolvere una tensione che il progetto ha scelto di avere: la radice
// `/` resta in inglese, perché è quella che Google indicizza (canonical su
// `/en/`), ma un visitatore con il browser in italiano deve poter arrivare alla
// versione italiana in un clic invece di doversi arrangiare.
//
// Il rilevamento NON cambia la lingua da solo qui. Se lo facesse, la pagina
// inglese servita a `/` diventerebbe italiana per una parte dei visitatori, e
// il canonical dichiarerebbe una cosa che l'utente non vede: un problema per la
// SEO e una sorpresa per chi arriva da un risultato di ricerca in inglese.
// Quindi: si osserva, si avvisa, e decide l'utente.
//
// L'avviso compare solo quando la lingua preferita dal browser è una di quelle
// servite E diversa da quella attiva. Per un browser giapponese non c'è niente
// da suggerire, e infatti non compare niente.
import { useState } from 'react'
import {
  LOCALE_LABELS,
  browserLanguages,
  detectLocale,
  useChangeLocale,
  useTranslation,
} from '../../i18n'
import { useLocaleStore } from '../../store/localeStore'

export function LocaleSuggestion() {
  const { t, locale } = useTranslation()
  // Anche qui `useChangeLocale`: se l'avviso compare su `/it/` e l'utente
  // sceglie inglese, la pagina deve passare a `/`, non solo cambiare una
  // preferenza che su quella pagina non ha effetto.
  const cambiaLingua = useChangeLocale()
  const chiuso = useLocaleStore((s) => s.suggestionDismissed)
  const dismissSuggestion = useLocaleStore((s) => s.dismissSuggestion)
  // Le preferenze del browser si leggono UNA volta, al montaggio: ricalcolarle a
  // ogni render non cambierebbe il risultato e le renderebbe dipendenti da un
  // valore che React non vede cambiare.
  const [preferita] = useState(() => detectLocale(browserLanguages()))

  if (chiuso) return null
  if (preferita === locale) return null

  const nome = LOCALE_LABELS[preferita]

  return (
    <div
      role="status"
      className="flex items-center gap-3 px-5 py-2.5 text-sm
        bg-landing-alt dark:bg-amoled-elevated text-landing-body dark:text-gray-300
        border-b border-landing-line dark:border-amoled-border"
    >
      <span className="min-w-0 flex-1">{t('langBanner.alsoAvailable', { language: nome })}</span>
      <button
        type="button"
        onClick={() => cambiaLingua(preferita)}
        className="shrink-0 min-h-[32px] px-3 py-1.5 rounded-full text-xs font-semibold
          bg-primary text-white dark:bg-purple-500 dark:text-amoled-bg hover:brightness-110 transition"
        aria-label={t('langBanner.switch', { language: nome })}
      >
        {nome}
      </button>
      <button
        type="button"
        onClick={dismissSuggestion}
        aria-label={t('langBanner.dismiss')}
        className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center
          text-landing-muted dark:text-gray-500 hover:bg-landing-alt dark:hover:bg-amoled-surface transition-colors"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  )
}
