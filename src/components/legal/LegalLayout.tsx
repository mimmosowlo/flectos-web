import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { useTranslation } from '../../i18n'
import { Trans } from '../../i18n/Trans'
import { REVISIONATE_DA_LEGALE } from '../../lib/legal/titolare'
import brandIcon from '../../assets/brand-icon.webp'

// Guscio comune alle pagine legali (/privacy, /terms, /security): header con
// ritorno alla home, skip-link e tipografia leggibile per testo lungo. Pagine
// pubbliche, raggiungibili senza login.
//
// `title` arriva già tradotto dalla pagina; `lastUpdated` è una DATA, non una
// frase: la formatta `Intl` nella lingua corrente (GLOSSARIO-i18n.md §4.4),
// così l’etichetta è UNA chiave con il segnaposto e il mese non si traduce a
// mano. La data è costruita a mezzanotte LOCALE, non UTC: con `Date.UTC` un
// utente a ovest di Greenwich vedrebbe il mese precedente.
// Il tratto marcato dell'avviso di bozza: grassetto, come nelle pagine.
function Forte({ children }: { children: React.ReactNode }) {
  return <strong>{children}</strong>
}

export function LegalLayout({ title, lastUpdated, children }: {
  title: string
  lastUpdated: Date
  children: React.ReactNode
}) {
  const { t, locale } = useTranslation()
  const data = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(lastUpdated)
  return (
    <div className="h-full overflow-y-auto bg-surface dark:bg-amoled-bg text-gray-900 dark:text-gray-100">
      <a
        href="#contenuto"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50
          focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        {t('legal.skipToContent')}
      </a>

      <header
        className="sticky top-0 z-30 backdrop-blur bg-surface/80 dark:bg-amoled-bg/80 border-b border-gray-200 dark:border-amoled-border"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav className="max-w-3xl mx-auto px-5 h-16 flex items-center justify-between" aria-label={t('legal.nav.main')}>
          <Link to="/" className="flex items-center gap-2 touch:min-h-11 font-semibold text-lg">
            <img src={brandIcon} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg ring-1 ring-purple-500/25" />
            FLECTOS
          </Link>
          {/* Il selettore sta QUI e non solo nella landing: chi arriva su
              /#/privacy da un risultato di ricerca in inglese deve poter
              passare all'italiano senza tornare indietro e senza cercare. */}
          <div className="flex items-center gap-2">
            <LocaleSwitcher />
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main id="contenuto" className="max-w-3xl mx-auto px-5 py-12">
        <h1 className="text-3xl font-bold mb-2">{title}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-8">{t('legal.lastUpdated', { date: data })}</p>
        {/* L'avviso di bozza sta in TESTA e non in fondo: una pagina legale si
            legge fino a dove serve, non fino in fondo, e chi si ferma a meta'
            deve aver gia' visto che il testo non e' stato rivisto da un legale.
            Sparisce mettendo `REVISIONATE_DA_LEGALE = true`, che e' un cancello
            SUO: quello del titolare e' un'altra cosa (vedi il commento li'). */}
        {!REVISIONATE_DA_LEGALE && (
          <p
            role="note"
            className="mb-8 px-4 py-3 rounded-lg text-sm
              bg-amber-50 text-amber-900 border border-amber-200
              dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/60"
          >
            <Trans k="legal.draft" code={Forte} />
          </p>
        )}
        <div className="space-y-6 text-[15px] leading-relaxed text-gray-700 dark:text-gray-300
          [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-gray-900 dark:[&_h2]:text-gray-100 [&_h2]:mt-8 [&_h2]:mb-2
          [&_a]:text-primary dark:[&_a]:text-purple-400 [&_a]:underline
          [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1
          [&_table]:w-full [&_table]:text-sm [&_table]:border-collapse
          [&_th]:text-left [&_th]:font-semibold [&_th]:py-2 [&_th]:pr-3
          [&_th]:border-b [&_th]:border-gray-300 dark:[&_th]:border-amoled-border
          [&_td]:align-top [&_td]:py-2 [&_td]:pr-3
          [&_td]:border-b [&_td]:border-gray-200 dark:[&_td]:border-amoled-border
          [&_strong]:text-gray-900 dark:[&_strong]:text-gray-100">
          {children}
        </div>

        <div className="mt-12 pt-6 border-t border-gray-200 dark:border-amoled-border">
          <Link to="/" className="inline-flex items-center touch:min-h-11 text-sm text-primary dark:text-purple-400 hover:underline">{t('legal.backHome')}</Link>
        </div>
      </main>
    </div>
  )
}
