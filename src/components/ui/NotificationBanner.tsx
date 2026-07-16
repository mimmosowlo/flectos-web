// src/components/ui/NotificationBanner.tsx
import { Icon } from './Icon'
import { useNotifications } from '../../hooks/useNotifications'
import { useNotificationStore } from '../../store/notificationStore'

export function NotificationBanner() {
  const { permissionStatus, requestPermission } = useNotifications()
  const { promptDismissed, setPromptDismissed } = useNotificationStore()

  // Mostra solo se il permesso non è ancora stato richiesto e l'utente non ha
  // già chiuso il banner con "Non ora" (scelta persistita: vedi notificationStore).
  if (permissionStatus !== 'default' || promptDismissed) return null

  return (
    <div className="mx-3 my-2 p-3 rounded-lg bg-purple-950/40 dark:bg-purple-950/60 border border-purple-800/50 text-sm">
      <p className="text-purple-200 mb-2 leading-snug flex items-start gap-1.5">
        <Icon name="bell" className="w-4 h-4 shrink-0 mt-0.5" /> Abilita le notifiche per ricevere avvisi sui nuovi messaggi.
      </p>
      <div className="flex gap-2">
        <button
          onClick={requestPermission}
          className="flex-1 py-1.5 rounded-md bg-purple-700 hover:bg-purple-600 text-white text-xs font-medium transition-colors"
        >
          Abilita
        </button>
        <button
          onClick={() => setPromptDismissed(true)}
          className="px-3 py-1.5 rounded-md bg-transparent hover:bg-white/10 text-gray-400 text-xs transition-colors"
        >
          Non ora
        </button>
      </div>
    </div>
  )
}
