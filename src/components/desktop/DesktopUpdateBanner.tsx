import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from '../../i18n'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { prefersReducedMotion, resolveExitDelay } from '../../hooks/usePresence'

export interface DesktopUpdateInfo {
  currentVersion: string
  latestVersion: string
  releaseUrl: string
}

export function DesktopUpdateBanner({
  info,
  onDismiss,
}: {
  info: DesktopUpdateInfo
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const timerRef = useRef<number | null>(null)
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss

  useEffect(() => {
    return () => {
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const requestDismiss = useCallback(() => {
    if (closingRef.current) return
    const delay = resolveExitDelay(150, prefersReducedMotion())
    if (delay === 0 || typeof window === 'undefined') {
      closingRef.current = true
      onDismissRef.current()
      return
    }
    closingRef.current = true
    setClosing(true)
    timerRef.current = window.setTimeout(() => onDismissRef.current(), delay)
  }, [])

  const handleDownload = () => {
    const bridge = getDesktopBridge()
    if (bridge) void bridge.updater.openDownload(info.releaseUrl).catch(() => {})
    requestDismiss()
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md
        flex items-center justify-between gap-3 px-4 py-3 rounded-2xl
        bg-amoled-surface/95 backdrop-blur-md text-gray-100 border border-purple-500/25 shadow-modal-dark
        ${closing ? 'motion-toast-out pointer-events-none' : 'motion-toast-in'}`}
      style={{ top: 'calc(var(--app-top, 0px) + var(--desktop-titlebar-h, 0px) + 0.75rem + env(safe-area-inset-top, 0px))' }}
    >
      <span className="text-sm leading-tight">
        {t('desktop.update.available', { version: info.latestVersion })}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={requestDismiss}
          className="px-3 py-1.5 text-sm text-gray-300 hover:text-white transition-colors"
        >
          {t('desktop.update.later')}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="px-4 py-1.5 bg-gradient-to-br from-primary to-primary-light hover:brightness-110 press-scale text-white text-sm font-medium rounded-lg shadow-violet-sm"
        >
          {t('desktop.update.download')}
        </button>
      </div>
    </div>
  )
}
