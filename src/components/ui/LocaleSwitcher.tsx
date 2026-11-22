// Selettore di lingua compatto, per le pagine dove l'utente non è autenticato.
//
// `LanguageSection` (in Impostazioni) è la versione estesa, con titolo e
// spiegazione: sta in un pannello dove c'è spazio per spiegare che la scelta
// resta sul dispositivo. Qui serve la stessa scelta in una riga di footer, per
// chi legge la landing o la schermata di accesso e non ha un pannello
// Impostazioni in cui entrare — cioè proprio chi l'inglese non lo capisce.
//
// `aria-pressed` e non un `role="tab"` o un radio: sono due pulsanti che
// alternano uno stato, e `aria-pressed` è ciò che lo screen reader annuncia
// ("English, premuto"). Un gruppo di radio con `name` condiviso qui sarebbe
// sbagliato: due selettori montati insieme nella stessa pagina (footer e
// banner) formerebbero un unico gruppo.
import { LOCALE_LABELS, SUPPORTED_LOCALES, useChangeLocale, useTranslation } from '../../i18n'

export function LocaleSwitcher({ className = '' }: { className?: string }) {
  const { t, locale } = useTranslation()
  // `useChangeLocale` e non `setLocale` diretto: su una pagina con prefisso
  // cambiare lingua significa cambiare URL, altrimenti canonical e hreflang
  // dichiarerebbero una lingua e la pagina ne mostrerebbe un'altra.
  const cambiaLingua = useChangeLocale()

  return (
    <div
      role="group"
      aria-label={t('settings.language.legend')}
      // Colori NEUTRI e non quelli della landing: questo componente vive sia nel
      // footer della landing sia nell'header delle pagine legali, che hanno due
      // tavolozze diverse. Con i token `landing-*` stonava sulla seconda.
      className={`inline-flex items-center rounded-full border border-gray-200 dark:border-amoled-border overflow-hidden ${className}`}
    >
      {SUPPORTED_LOCALES.map((l) => {
        const attiva = locale === l
        return (
          <button
            key={l}
            type="button"
            aria-pressed={attiva}
            onClick={() => cambiaLingua(l)}
            className={`min-h-[32px] touch:min-h-11 px-3 py-1.5 text-xs font-medium transition-colors ${
              attiva
                ? 'bg-primary text-white dark:bg-purple-500 dark:text-amoled-bg'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated'
            }`}
          >
            {/* Endonimo: "Italiano" resta "Italiano" anche nella pagina inglese. */}
            {LOCALE_LABELS[l]}
          </button>
        )
      })}
    </div>
  )
}
