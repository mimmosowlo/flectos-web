import { useState } from 'react'
import { Icon } from './Icon'
import { usePWAInstall } from '../../hooks/usePWAInstall'
import { useTranslation } from '../../i18n'
import { isDesktop } from '../../lib/desktop/bridge'

// Scelta persistita: se l'utente nasconde il banner non lo riproponiamo.
const DISMISS_KEY = 'flectos-install-dismissed'

export function isIosSafariEnv(
  ua: string,
  platform: string,
  maxTouchPoints: number,
  standalone: boolean,
): boolean {
  const ios = /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)
  return ios && !otherBrowser && !standalone
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  const standalone =
    nav.standalone === true ||
    (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches === true)
  return isIosSafariEnv(nav.userAgent, nav.platform ?? '', nav.maxTouchPoints ?? 0, standalone)
}

export function InstallBanner() {
  const { t } = useTranslation()
  const { canInstall, install, isInstalled } = usePWAInstall()
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })
  const [expandedIos, setExpandedIos] = useState(false)

  const showIosGuide = !canInstall && !isInstalled && isIosSafari()

  // Nessun render se l'app è già installata in modalità standalone, se il browser
  // non supporta né beforeinstallprompt né la guida iOS, o se il banner è chiuso.
  if (isDesktop() || (!canInstall && !showIosGuide) || dismissed) return null

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* storage non disponibile */ }
    setDismissed(true)
  }

  if (showIosGuide) {
    return (
      <div className="motion-banner-in px-3 py-2.5 bg-purple-900/85 border-b border-purple-700/50 dark:border-purple-800/50 text-purple-100">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpandedIos((v) => !v)}
            className="text-left text-xs font-medium leading-tight flex-1"
          >
            {t('ui.install.iosTitle')}
            <span className="ml-1.5 underline opacity-85">
              {expandedIos ? t('ui.install.iosHide') : t('ui.install.iosShowSteps')}
            </span>
          </button>
          <button
            onClick={dismiss}
            aria-label={t('ui.dismiss')}
            className="w-6 h-6 touch:w-9 touch:h-9 flex items-center justify-center text-purple-200 hover:text-white hover:bg-white/10 rounded-full transition-colors shrink-0"
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
        {expandedIos && (
          <ol className="mt-2 pt-2 border-t border-purple-700/50 space-y-1 text-xs text-purple-100/95 list-decimal list-inside">
            <li>{t('ui.install.iosStep1')}</li>
            <li>{t('ui.install.iosStep2')}</li>
          </ol>
        )}
      </div>
    )
  }

  return (
    <div className="motion-banner-in flex items-center justify-between gap-2 px-3 py-2 bg-purple-900/80 border-b border-purple-700/50 dark:border-purple-800/50">
      <span className="text-purple-100 text-xs leading-tight">
        {t('ui.install.text')}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        {canInstall && (
          <button
            onClick={install}
            className="px-3 py-1 touch:min-h-9 bg-purple-600 hover:bg-purple-500 active:bg-purple-700 press-scale text-white text-xs font-medium rounded-full transition-colors"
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
