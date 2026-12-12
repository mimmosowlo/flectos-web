import { useState } from 'react'
import { Icon } from './Icon'
import { usePWAInstall } from '../../hooks/usePWAInstall'
import { useTranslation } from '../../i18n'

// Scelta persistita: se l'utente nasconde il banner non lo riproponiamo.
const DISMISS_KEY = 'flectos-install-dismissed'

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua)
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return ios && !otherBrowser && !standalone
}

export function InstallBanner() {
  const { t } = useTranslation()
  const { canInstall, install, isInstalled } = usePWAInstall()
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })

  const showIosGuide = !canInstall && !isInstalled && isIosSafari()

  // Nessun render se l'app è già installata in modalità standalone, se il browser
  // non supporta né beforeinstallprompt né la guida iOS, o se il banner è chiuso.
  if ((!canInstall && !showIosGuide) || dismissed) return null

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* storage non disponibile */ }
    setDismissed(true)
  }

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-purple-900/80 border-b border-purple-700/50 dark:border-purple-800/50">
      <span className="text-purple-100 text-xs leading-tight">
        {showIosGuide ? t('ui.install.iosHint') : t('ui.install.text')}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        {canInstall && (
          <button
            onClick={install}
            className="px-3 py-1 touch:min-h-9 bg-purple-600 hover:bg-purple-500 active:bg-purple-700 text-white text-xs font-medium rounded-full transition-colors"
          >
            {t('ui.install.button')}
          </button>
        )}
        <button
          onClick={dismiss}
          aria-label={t('ui.dismiss')}
          className="w-6 h-6 touch:w-9 touch:h-9 flex items-center justify-center text-purple-200 hover:text-white hover:bg-white/10 rounded-full transition-colors"
        >
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
