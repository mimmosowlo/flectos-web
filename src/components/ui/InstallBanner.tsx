import { useState } from 'react'
import { Icon } from './Icon'
import { usePWAInstall } from '../../hooks/usePWAInstall'
import { useTranslation } from '../../i18n'

// Scelta persistita: se l'utente nasconde il banner non lo riproponiamo.
const DISMISS_KEY = 'flectos-install-dismissed'

export function InstallBanner() {
  const { t } = useTranslation()
  const { canInstall, install } = usePWAInstall()
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })

  // Nessun render se il browser non supporta l'installazione, se l'app è già
  // installata in modalità standalone, o se l'utente ha chiuso il banner.
  if (!canInstall || dismissed) return null

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* storage non disponibile */ }
    setDismissed(true)
  }

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-purple-900/80 border-b border-purple-700/50 dark:border-purple-800/50">
      <span className="text-purple-100 text-xs leading-tight">
        {t('ui.install.text')}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={install}
          className="px-3 py-1 bg-purple-600 hover:bg-purple-500 active:bg-purple-700 text-white text-xs font-medium rounded-full transition-colors"
        >
          {t('ui.install.button')}
        </button>
        <button
          onClick={dismiss}
          aria-label={t('ui.dismiss')}
          className="w-6 h-6 flex items-center justify-center text-purple-200 hover:text-white hover:bg-white/10 rounded-full transition-colors"
        >
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
