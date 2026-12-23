import { useSWUpdateStore } from '../../store/swUpdateStore'
import { useTranslation } from '../../i18n'

// Avviso "Nuova versione disponibile" (#15). Compare quando il SW ha un
// aggiornamento in waiting; il reload parte solo se l'utente clicca "Ricarica",
// così non si perde il contesto di una conversazione in corso.
export function UpdateBanner() {
  const { t } = useTranslation()
  const needRefresh = useSWUpdateStore(s => s.needRefresh)
  const update = useSWUpdateStore(s => s.update)
  const dismiss = useSWUpdateStore(s => s.dismiss)

  if (!needRefresh) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md
        flex items-center justify-between gap-3 px-4 py-3 rounded-xl shadow-lg
        bg-amoled-surface text-gray-100 border border-amoled-border"
      style={{ top: 'calc(var(--app-top, 0px) + 0.75rem + env(safe-area-inset-top, 0px))' }}
    >
      <span className="text-sm leading-tight">{t('ui.update.available')}</span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={dismiss}
          className="px-3 py-1.5 text-sm text-gray-400 hover:text-gray-200 transition-colors"
        >
          {t('ui.update.later')}
        </button>
        <button
          onClick={() => update?.()}
          className="px-4 py-1.5 bg-primary hover:bg-primary-light text-white text-sm font-medium rounded-lg transition-colors"
        >
          {t('ui.update.reload')}
        </button>
      </div>
    </div>
  )
}
