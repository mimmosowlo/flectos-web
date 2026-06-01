import { RelayManager } from './RelayManager'
import { useNotificationStore } from '../../store/notificationStore'
import { useNotifications } from '../../hooks/useNotifications'

interface SettingsPanelProps {
  onClose: () => void
}

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const { enabled, setEnabled, showPreview, setShowPreview } = useNotificationStore()
  const { permissionStatus, requestPermission, canNotify } = useNotifications()

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/40 dark:bg-black/70">
      {/* overflow-hidden taglia qualsiasi overflow dei figli */}
      <div className="w-full max-w-md bg-white dark:bg-amoled-surface dark:border dark:border-amoled-border rounded-2xl shadow-xl dark:shadow-none flex flex-col max-h-[90vh] overflow-hidden">

        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-gray-100 dark:border-amoled-border shrink-0">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Impostazioni</h2>
          <button
            onClick={onClose}
            className="text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-300 text-xl leading-none transition-colors shrink-0"
          >
            ✕
          </button>
        </div>

        {/* overflow-x-hidden taglia overflow orizzontale dei figli; min-h-0 abilita scroll verticale */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 p-5 space-y-6">

          {/* Sezione Relay */}
          <div className="w-full min-w-0">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              🔌 Relay
            </h3>
            <RelayManager />
          </div>

          {/* Sezione Notifiche — Sessione 27 */}
          <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
            <h3 className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider mb-3">
              🔔 Notifiche
            </h3>

            {permissionStatus === 'unsupported' && (
              <p className="text-xs text-gray-400 dark:text-gray-600">
                Le notifiche non sono supportate su questo browser.
              </p>
            )}

            {permissionStatus === 'denied' && (
              <p className="text-xs text-red-400 mb-2">
                Notifiche bloccate. Per abilitarle, modifica i permessi nelle impostazioni del browser.
              </p>
            )}

            {permissionStatus === 'default' && (
              <button
                onClick={requestPermission}
                className="w-full mb-3 py-2 rounded-xl bg-purple-700 hover:bg-purple-600 active:bg-purple-800 text-white text-sm font-medium transition-colors"
              >
                Chiedi permesso notifiche
              </button>
            )}

            {canNotify && (
              <div className="space-y-3">
                <label className="flex items-center justify-between cursor-pointer select-none gap-4">
                  <span className="text-sm text-gray-700 dark:text-gray-300">
                    Abilita notifiche messaggi
                  </span>
                  <div
                    onClick={() => setEnabled(!enabled)}
                    className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      enabled ? 'bg-purple-600' : 'bg-gray-300 dark:bg-gray-600'
                    }`}
                  >
                    <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      enabled ? 'translate-x-5' : 'translate-x-0.5'
                    }`} />
                  </div>
                </label>

                {/* Fix SEC-9: opzione per nascondere il testo nelle notifiche */}
                {enabled && (
                  <label className="flex items-center justify-between cursor-pointer select-none gap-4">
                    <div className="min-w-0">
                      <span className="text-sm text-gray-700 dark:text-gray-300">
                        Mostra anteprima messaggio
                      </span>
                      <p className="text-xs text-gray-400 dark:text-gray-600 mt-0.5">
                        Se disabilitato, mostra solo "Nuovo messaggio"
                      </p>
                    </div>
                    <div
                      onClick={() => setShowPreview(!showPreview)}
                      className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                        showPreview ? 'bg-purple-600' : 'bg-gray-300 dark:bg-gray-600'
                      }`}
                    >
                      <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        showPreview ? 'translate-x-5' : 'translate-x-0.5'
                      }`} />
                    </div>
                  </label>
                )}
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  )
}
