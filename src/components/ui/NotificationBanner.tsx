// src/components/ui/NotificationBanner.tsx
import { Icon } from './Icon'
import { useNotifications } from '../../hooks/useNotifications'
import { useNotificationStore } from '../../store/notificationStore'
import { useTranslation } from '../../i18n'

export function NotificationBanner() {
  const { t } = useTranslation()
  const { permissionStatus, requestPermission } = useNotifications()
  const { promptDismissed, setPromptDismissed } = useNotificationStore()

  // Mostra solo se il permesso non è ancora stato richiesto e l'utente non ha
  // già chiuso il banner con "Non ora" (scelta persistita: vedi notificationStore).
  if (permissionStatus !== 'default' || promptDismissed) return null

  return (
    <div className="motion-banner-in mx-3 my-2 p-3 rounded-lg bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800/50 text-sm">
      <p className="text-purple-900 dark:text-purple-200 mb-2 leading-snug flex items-start gap-1.5">
        <Icon name="bell" className="w-4 h-4 shrink-0 mt-0.5" /> {t('ui.notifications.text')}
      </p>
      <div className="flex gap-2">
        <button
          onClick={requestPermission}
          className="flex-1 py-1.5 rounded-md bg-purple-700 hover:bg-purple-600 press-scale text-white text-xs font-medium transition-colors"
        >
          {t('ui.notifications.enable')}
        </button>
        <button
          onClick={() => setPromptDismissed(true)}
          className="px-3 py-1.5 rounded-md bg-transparent hover:bg-purple-100 dark:hover:bg-white/10 text-gray-600 dark:text-gray-400 text-xs transition-colors"
        >
          {t('ui.notifications.later')}
        </button>
      </div>
    </div>
  )
}
