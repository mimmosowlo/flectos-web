import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useNotificationStore } from '../../store/notificationStore'
import { Icon } from '../ui/Icon'
import {
  listExposures,
  postureSummary,
  type Exposure,
  type PostureTab,
} from '../../lib/settings/privacyPosture'

/**
 * Legge lo stato reale e restituisce le esposizioni attive.
 *
 * Sta qui e non dentro il modulo puro perché quello non deve conoscere gli
 * store: è ciò che lo rende testabile senza montare mezza applicazione.
 */
export function useExposures(): Exposure[] {
  const s = useSettingsStore()
  const notifiche = useNotificationStore()
  const loginMethod = useAuthStore((a) => a.loginMethod)
  return listExposures({
    showExternalAvatars: s.showExternalAvatars,
    relayDiscovery: s.relayDiscovery,
    showConversationPreview: s.showConversationPreview,
    notificationsEnabled: notifiche.enabled,
    notificationPreview: notifiche.showPreview,
    pushAllAccounts: s.pushAllAccounts,
    remoteLogin: isRemoteLogin(loginMethod ?? 'generated'),
    encryptAtRestRemote: s.encryptAtRestRemote,
    uploadServer: s.uploadServer,
    ownOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    callsEnabled: s.callsEnabled,
    callsAllowFrom: s.callsAllowFrom,
    callsForceRelay: s.callsForceRelay,
    callsRelayStrangers: s.callsRelayStrangers,
  })
}

/**
 * Riga di postura in cima alle Impostazioni.
 *
 * Risponde alla domanda che oggi richiede di leggere tredici controlli: «sono
 * esposto?». Conta su TUTTE le tab, non solo su Privacy — le opzioni che
 * espongono stanno anche in Rete (testo nelle notifiche, notifiche
 * multi-identità) e in Spazio (media pubblici su un server di terzi), e un
 * conteggio parziale sarebbe una bugia per omissione.
 *
 * Verde quando non c'è niente da segnalare: un avviso che è sempre acceso
 * smette di essere letto, quindi lo stato tranquillo deve esistere ed essere
 * raggiungibile.
 */
export function PostureBanner({ onGoToTab }: { onGoToTab: (tab: PostureTab) => void }) {
  const esposizioni = useExposures()

  if (esposizioni.length === 0) {
    return (
      <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25">
        <span className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
          <Icon name="shield" className="w-4 h-4" />
        </span>
        <p className="text-xs text-gray-700 dark:text-gray-300">
          <b className="font-semibold">Nessuna impostazione ti espone.</b> Le opzioni che rivelano
          qualcosa su di te sono tutte disattivate.
        </p>
      </div>
    )
  }

  return (
    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25">
      <div className="flex items-start gap-2.5">
        <span className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
          <Icon name="alert" className="w-4 h-4" />
        </span>
        <p className="text-xs text-gray-700 dark:text-gray-300">
          <b className="font-semibold">{postureSummary(esposizioni)}</b>
        </p>
      </div>
      <ul className="mt-2 pl-[26px] space-y-1">
        {esposizioni.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              onClick={() => onGoToTab(e.tab)}
              className="text-xs text-left text-amber-700 dark:text-amber-400 hover:underline"
            >
              {e.label} <span aria-hidden>›</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
