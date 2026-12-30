import { useSWUpdateStore } from '../../store/swUpdateStore'
import { useTranslation } from '../../i18n'
import { usePresence } from '../../hooks/usePresence'

// Avviso "Nuova versione disponibile" (#15). Compare quando il SW ha un
// aggiornamento in waiting; il reload parte solo se l'utente clicca "Ricarica",
// così non si perde il contesto di una conversazione in corso.
export function UpdateBanner() {
  const { t } = useTranslation()
  const needRefresh = useSWUpdateStore(s => s.needRefresh)
  const update = useSWUpdateStore(s => s.update)
  const dismiss = useSWUpdateStore(s => s.dismiss)
  const { mounted, state } = usePresence(needRefresh, 150)

  if (!mounted) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md
        flex items-center justify-between gap-3 px-4 py-3 rounded-2xl
        bg-amoled-surface/95 backdrop-blur-md text-gray-100 border border-purple-500/25 shadow-modal-dark
        ${state === 'closing' ? 'motion-toast-out pointer-events-none' : 'motion-toast-in'}`}
      style={{ top: 'calc(var(--app-top, 0px) + var(--desktop-titlebar-h, 0px) + 0.75rem + env(safe-area-inset-top, 0px))' }}
    >
      <span className="text-sm leading-tight">{t('ui.update.available')}</span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={dismiss}
          className="px-3 py-1.5 text-sm text-gray-300 hover:text-white transition-colors"
        >
          {t('ui.update.later')}
        </button>
        <button
          onClick={() => update?.()}
          className="px-4 py-1.5 bg-gradient-to-br from-primary to-primary-light hover:brightness-110 press-scale text-white text-sm font-medium rounded-lg shadow-violet-sm"
        >
          {t('ui.update.reload')}
        </button>
      </div>
    </div>
  )
}
