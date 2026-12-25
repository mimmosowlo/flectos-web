import { useTranslation } from '../../i18n'
import { getDesktopBridge } from '../../lib/desktop/bridge'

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

  const handleDownload = () => {
    const bridge = getDesktopBridge()
    if (bridge) void bridge.updater.openDownload(info.releaseUrl).catch(() => {})
    onDismiss()
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md
        flex items-center justify-between gap-3 px-4 py-3 rounded-xl shadow-lg
        bg-amoled-surface text-gray-100 border border-amoled-border"
      style={{ top: 'calc(var(--app-top, 0px) + 0.75rem + env(safe-area-inset-top, 0px))' }}
    >
      <span className="text-sm leading-tight">
        {t('desktop.update.available', { version: info.latestVersion })}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onDismiss}
          className="px-3 py-1.5 text-sm text-gray-300 hover:text-white transition-colors"
        >
          {t('desktop.update.later')}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="px-4 py-1.5 bg-primary hover:bg-primary-light text-white text-sm font-medium rounded-lg transition-colors"
        >
          {t('desktop.update.download')}
        </button>
      </div>
    </div>
  )
}
