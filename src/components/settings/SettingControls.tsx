import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from '../../i18n'

// Primitivi condivisi delle Impostazioni: interruttore, riga, gruppo.
//
// Sostituiscono il vecchio `ToggleRow`, che era un <label> attorno a dei <div>
// con onClick: senza <input>, un interruttore non è raggiungibile da tastiera,
// non ha uno stato che uno screen reader possa annunciare, e il <label> non
// etichetta niente. Qui la pillola è disegnata SOPRA un checkbox nativo, che
// porta con sé fuoco, tastiera e semantica senza doverli ricostruire.

/**
 * Interruttore. La pillola è 44×26 e l'area cliccabile copre l'intera riga:
 * i 40×20 di prima erano sotto il minimo di 44px per il tocco su iOS e Android.
 *
 * Il colore dice SOLO lo stato, grigio spento, viola acceso, sempre. Che
 * un'impostazione esponga o no si legge dalla riga (vedi `exposes` in
 * SettingRow), mai dall'interruttore: lo stesso colore su due stati opposti non
 * distinguerebbe più niente, e un interruttore ambra da spento si legge come
 * "acceso, ma strano".
 */
export function SettingSwitch({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  /** Etichetta accessibile: il testo della riga, per chi non la vede. */
  label: string
}) {
  return (
    <span className={`relative inline-flex shrink-0 ${disabled ? 'opacity-50' : ''}`}>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 w-full h-full opacity-0 m-0 cursor-pointer disabled:cursor-not-allowed"
      />
      <span
        aria-hidden
        className={`w-11 h-[26px] rounded-full transition-colors pointer-events-none
          peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2
          peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-offset-amoled-surface
          ${checked ? 'bg-gradient-to-br from-primary-light to-purple-500' : 'bg-gray-300 dark:bg-amoled-muted'}`}
      >
        <span
          className={`block w-5 h-5 mt-[3px] rounded-full bg-white shadow transition-transform duration-200 ease-spring-soft
            ${checked ? 'translate-x-[21px]' : 'translate-x-[3px]'}`}
        />
      </span>
    </span>
  )
}

/**
 * Opzione a scelta esclusiva, sopra un radio NATIVO.
 *
 * Stessa scelta di `SettingSwitch` e per le stesse ragioni: la semantica la
 * porta l'`<input>`, non un `<div>` con `onClick`. Da qui arrivano gratis il
 * fuoco da tastiera, le frecce per cambiare opzione, il raggruppamento in un
 * `name` e l'annuncio dello screen reader ("2 di 2"). Ricostruirli a mano è il
 * modo in cui questi controlli diventano invisibili a chi non usa il mouse.
 *
 * L'etichetta è l'intera riga: il bersaglio di tocco è largo quanto il
 * pannello, non quanto il pallino.
 */
export function SettingRadio({
  name,
  value,
  checked,
  onChange,
  label,
}: {
  name: string
  value: string
  checked: boolean
  onChange: () => void
  /** Testo dell'opzione. Endonimo per le lingue: "Italiano", non "Italian". */
  label: string
}) {
  return (
    <label
      className="flex items-center gap-3.5 py-3 min-h-[44px] cursor-pointer
        border-t border-t-gray-100 dark:border-t-amoled-border first:border-t-0"
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="peer sr-only"
      />
      {/* Pallino disegnato sopra il radio nascosto. Il puntino interno è un
          ::after e non un altro <span>: con un figlio servirebbe `group` più
          `peer`, due meccanismi per una cosa sola, e la condizione smetterebbe
          di essere "questo input è selezionato". */}
      <span
        aria-hidden
        className="relative w-5 h-5 shrink-0 rounded-full border-2 border-gray-300 dark:border-amoled-muted
          transition-colors
          peer-checked:border-primary dark:peer-checked:border-purple-400
          peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2
          peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-offset-amoled-surface
          after:content-[''] after:absolute after:inset-[3px] after:rounded-full
          after:bg-primary dark:after:bg-purple-400
          after:scale-0 peer-checked:after:scale-100 after:transition-transform"
      />
      <span className="text-sm text-gray-700 dark:text-gray-300 peer-checked:font-medium">
        {label}
      </span>
    </label>
  )
}

/**
 * Riga di impostazione.
 *
 * `exposes` marca la riga quando l'impostazione, COM'È ADESSO, espone qualcosa:
 * barra ambra a sinistra e pastiglia. Va passato come condizione sul valore
 * corrente, non come proprietà fissa dell'opzione, "avatar da server esterni"
 * da spento non toglie privacy a nessuno, e marcarlo comunque insegnerebbe a
 * ignorare il marcatore.
 *
 * `why` è il paragrafo lungo: resta chiuso e si apre su richiesta. Le
 * spiegazioni complete restano, ma sette paragrafi di fila non li legge nessuno
 * oltre il terzo.
 */
export function SettingRow({
  title,
  description,
  why,
  exposes = false,
  control,
  onClick,
}: {
  title: string
  description?: ReactNode
  why?: ReactNode
  exposes?: boolean
  control?: ReactNode
  /** Se presente, l'intera riga diventa un pulsante con freccia. */
  onClick?: () => void
}) {
  const [open, setOpen] = useState(false)
  const whyId = useId()
  const { t } = useTranslation()

  const contenuto = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-gray-700 dark:text-gray-300">{title}</span>
          {exposes && (
            <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
              {t('settings.exposes.badge')}
            </span>
          )}
        </span>
        {description && (
          <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{description}</span>
        )}
        {why && (
          <>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={whyId}
              onClick={(e) => {
                e.stopPropagation()
                setOpen((v) => !v)
              }}
              className="mt-1 text-xs font-medium text-primary dark:text-purple-300 hover:underline"
            >
              {open ? t('settings.hide') : t('settings.why')}
            </button>
            {open && (
              <span id={whyId} className="motion-banner-in block text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                {why}
              </span>
            )}
          </>
        )}
      </span>
      {control}
      {onClick && (
        <span aria-hidden className="text-gray-500 dark:text-gray-400 text-lg leading-none pt-0.5">
          ›
        </span>
      )}
    </>
  )

  // Il separatore è sulla RIGA e non un `divide-y` sul gruppo: `divide-gray-100`
  // compila in `border-color` (tutti e quattro i lati) con una specificità più
  // alta di `border-amber-500` sul figlio, e vinceva sulla barra dell'ambra
  // ridipingendola di grigio. Qui ogni lato ha il suo colore esplicito e non c'è
  // niente che possa sovrascriverlo.
  const classi = `w-full flex items-start gap-3.5 py-3 min-h-[44px]
    border-t border-t-gray-100 dark:border-t-amoled-border first:border-t-0 ${
    exposes
      ? 'border-l-[3px] border-l-amber-500 pl-2.5 -ml-3.5 rounded-r-lg bg-gradient-to-r from-amber-50 to-transparent dark:from-amber-500/[0.07]'
      : ''
  }`

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${classi} text-left`}>
        {contenuto}
      </button>
    )
  }
  return <div className={classi}>{contenuto}</div>
}

/**
 * Gruppo di righe con titolo, e un sottotitolo per la premessa comune.
 *
 * Il sottotitolo esiste per dire UNA volta quello che prima ogni riga ripeteva:
 * i tre toggle di sincronizzazione avevano tre paragrafi che spiegavano tre
 * volte che il dato è cifrato e leggibile solo dal proprietario.
 */
export function SettingGroup({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="border-t border-gray-100 dark:border-amoled-border pt-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        {title}
      </h3>
      {subtitle && (
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-[46ch]">{subtitle}</p>
      )}
      <div className="mt-1">{children}</div>
    </section>
  )
}
