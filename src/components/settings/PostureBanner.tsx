import { useState, type ReactNode } from 'react'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useNotificationStore } from '../../store/notificationStore'
import { useAtRestStore } from '../../store/atRestStore'
import { useRelayAvailability } from '../../lib/calls/useRelayAvailability'
import { Icon } from '../ui/Icon'
import { getBackendOrigin } from '../../lib/desktop/bridge'
import { useTranslation } from '../../i18n'
import { Trans } from '../../i18n/Trans'
import {
  listExposures,
  postureSummary,
  type Exposure,
  type PostureTab,
} from '../../lib/settings/privacyPosture'

/** Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`). */
function Bold({ children }: { children: ReactNode }) {
  return <b className="font-semibold">{children}</b>
}

/**
 * Legge lo stato reale e restituisce le esposizioni attive.
 *
 * Sta qui e non dentro il modulo puro perché quello non deve conoscere gli
 * store: è ciò che lo rende testabile senza montare mezza applicazione.
 */
export function useExposures(): Exposure[] {
  const s = useSettingsStore()
  const notifiche = useNotificationStore()
  const atRest = useAtRestStore()
  const loginMethod = useAuthStore((a) => a.loginMethod)
  // Le due opzioni di relay non contano come protezione se un relay non c'è.
  const relayDisponibile = useRelayAvailability(s.callsEnabled)
  return listExposures({
    showExternalAvatars: s.showExternalAvatars,
    relayDiscovery: s.relayDiscovery,
    showConversationPreview: s.showConversationPreview,
    notificationsEnabled: notifiche.enabled,
    notificationPreview: notifiche.showPreview,
    pushAllAccounts: s.pushAllAccounts,
    remoteLogin: isRemoteLogin(loginMethod ?? 'generated'),
    encryptAtRestRemote: s.encryptAtRestRemote,
    atRestDegradato: atRest.degradato,
    uploadServer: s.uploadServer,
    ownOrigin: getBackendOrigin(),
    callsEnabled: s.callsEnabled,
    callsAllowFrom: s.callsAllowFrom,
    callsForceRelay: s.callsForceRelay,
    callsRelayStrangers: s.callsRelayStrangers,
    callsRelayAvailable: relayDisponibile,
  })
}

/**
 * Riga di postura in cima alle Impostazioni.
 *
 * Risponde alla domanda che oggi richiede di leggere tredici controlli: «sono
 * esposto?». Conta su TUTTE le tab, non solo su Privacy, le opzioni che
 * espongono stanno anche in Rete (testo nelle notifiche, notifiche
 * multi-identità) e in Spazio (media pubblici su un server di terzi), e un
 * conteggio parziale sarebbe una bugia per omissione.
 *
 * Verde quando non c'è niente da segnalare: un avviso che è sempre acceso
 * smette di essere letto, quindi lo stato tranquillo deve esistere ed essere
 * raggiungibile.
 */
export function PostureBanner({ onGoToTab }: { onGoToTab: (tab: PostureTab) => void }) {
  const { t, locale } = useTranslation()
  const esposizioni = useExposures()
  // Nascosto per questa sola apertura: stato locale, non persistito. Il pannello
  // viene smontato alla chiusura, quindi riaprendolo l'avviso torna.
  //
  // Deliberato: un "non mostrare più" trasformerebbe un promemoria in qualcosa
  // che si spegne una volta e non si rivede, proprio mentre la configurazione
  // continua a cambiare. Nascondere costa un tocco, e nulla va perso, le righe
  // interessate restano marcate nelle rispettive schede.
  const [nascosto, setNascosto] = useState(false)

  if (nascosto) return null

  if (esposizioni.length === 0) {
    return (
      <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25">
        <span className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
          <Icon name="shield" className="w-4 h-4" />
        </span>
        <p className="text-xs text-gray-700 dark:text-gray-300">
          <Trans k="settings.posture.clear" code={Bold} />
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
        <p className="flex-1 text-xs text-gray-700 dark:text-gray-300">
          <b className="font-semibold">{postureSummary(esposizioni, locale)}</b>
        </p>
        <button
          type="button"
          onClick={() => setNascosto(true)}
          aria-label={t('settings.posture.dismissAria')}
          title={t('settings.posture.dismissTitle')}
          className="shrink-0 -m-2 w-9 h-9 flex items-center justify-center rounded-lg text-amber-700/60 dark:text-amber-400/60 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-500/10 transition-colors"
        >
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
      <ul className="mt-2 pl-[26px] space-y-1">
        {esposizioni.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              onClick={() => onGoToTab(e.tab)}
              className="text-xs text-left text-amber-700 dark:text-amber-400 hover:underline"
            >
              {t(e.labelKey)} <span aria-hidden>›</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
