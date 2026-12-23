import { useEffect, useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { isPushSupported, isSubscribed, sendTestPush, subscribeToPush, unsubscribeFromPush } from '../../lib/push/pushClient'
import { SettingRow, SettingSwitch } from './SettingControls'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

// Toggle "Notifiche push" (Fase 3): sveglia l'app anche quando è chiusa. Compare
// solo se il browser supporta il Web Push. Il push è vuoto: nessun contenuto passa
// dal server. Su iOS funziona solo come PWA installata (16.4+).

export function PushToggle() {
  const { t } = useTranslation()
  const { loginMethod } = useAuthStore()
  const pushAllAccounts = useSettingsStore((st) => st.pushAllAccounts)
  const setPushAllAccounts = useSettingsStore((st) => st.setPushAllAccounts)
  const [supported] = useState(isPushSupported())
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testNote, setTestNote] = useMessaggio()
  const [note, setNote] = useMessaggio()

  useEffect(() => {
    if (supported) isSubscribed().then(setOn).catch(() => setOn(false))
  }, [supported])

  if (!supported) return null

  async function toggle() {
    setBusy(true)
    setNote(null)
    try {
      if (on) {
        await unsubscribeFromPush(loginMethod)
        setOn(false)
      } else {
        const ok = await subscribeToPush(loginMethod, !pushAllAccounts)
        if (ok) setOn(true)
        else setNote({ chiave: 'settings.push.error.activate' })
      }
    } catch {
      setNote({ chiave: 'settings.push.error.generic' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pt-1">
      <SettingRow
        title={t('settings.push.title')}
        description={t('settings.push.subtitle')}
        control={
          <SettingSwitch
            label={t('settings.push.title')}
            checked={on}
            disabled={busy}
            onChange={() => { if (!busy) void toggle() }}
          />
        }
      />
      {note && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400 mt-1">{note}</p>}

      {on && (
        <div className="mt-3">
          <SettingRow
            title={t('settings.push.all.title')}
            description={
              pushAllAccounts
                ? t('settings.push.all.on')
                : t('settings.push.all.off')
            }
            why={t('settings.push.all.why')}
            exposes={pushAllAccounts}
            control={
              <SettingSwitch
                label={t('settings.push.all.title')}
                checked={pushAllAccounts}
                onChange={(v) => {
                  setPushAllAccounts(v)
                  // Ri-registra subito con la nuova regola: cambiare l'opzione
                  // senza riallineare il gateway la lascerebbe senza effetto
                  // fino al prossimo cambio identità.
                  void subscribeToPush(loginMethod, !v).catch(() => {})
                }}
              />
            }
          />
          {pushAllAccounts && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1 pl-0.5">
              {t('settings.push.all.note')}
            </p>
          )}
          <div className="mt-3 flex flex-col items-start gap-1.5">
            <button
              type="button"
              disabled={testing || busy}
              onClick={() => {
                setTesting(true)
                setTestNote(null)
                void sendTestPush(loginMethod, 5)
                  .then((outcome) => {
                    if (outcome === 'scheduled' || outcome === 'sent') {
                      setTestNote({ chiave: 'settings.push.test.scheduled' })
                    } else {
                      setTestNote({ chiave: 'settings.push.test.failed' })
                    }
                  })
                  .catch(() => setTestNote({ chiave: 'settings.push.test.failed' }))
                  .finally(() => setTesting(false))
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-amoled-border text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-elevated disabled:opacity-50 transition"
            >
              {testing ? t('settings.push.test.sending') : t('settings.push.test.action')}
            </button>
            {testNote && (
              <p className="text-xs text-gray-500 dark:text-gray-400">{testNote}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
