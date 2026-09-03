import { useEffect, useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { isPushSupported, isSubscribed, subscribeToPush, unsubscribeFromPush } from '../../lib/push/pushClient'
import { SettingRow, SettingSwitch } from './SettingControls'

// Toggle "Notifiche push" (Fase 3): sveglia l'app anche quando è chiusa. Compare
// solo se il browser supporta il Web Push. Il push è vuoto: nessun contenuto passa
// dal server. Su iOS funziona solo come PWA installata (16.4+).

export function PushToggle() {
  const { loginMethod } = useAuthStore()
  const pushAllAccounts = useSettingsStore((st) => st.pushAllAccounts)
  const setPushAllAccounts = useSettingsStore((st) => st.setPushAllAccounts)
  const [supported] = useState(isPushSupported())
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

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
        else setNote('Impossibile attivare il push (permesso negato o servizio non disponibile).')
      }
    } catch {
      setNote('Operazione non riuscita. Riprova.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pt-1">
      <label className="flex items-center justify-between cursor-pointer select-none gap-4">
        <div className="min-w-0">
          <span className="text-sm text-gray-700 dark:text-gray-300">Notifiche push (app chiusa)</span>
          <p className="text-xs text-gray-400 dark:text-gray-600 mt-0.5">
            Ti avvisa dei nuovi messaggi anche ad app chiusa. Il push è vuoto: il server non vede nulla.
          </p>
        </div>
        <div
          onClick={() => { if (!busy) void toggle() }}
          className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
            on ? 'bg-gradient-to-br from-primary-light to-purple-500' : 'bg-gray-300 dark:bg-gray-600'
          } ${busy ? 'opacity-60' : ''}`}
        >
          <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </div>
      </label>
      {note && <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">{note}</p>}

      {on && (
        <div className="mt-3">
          <SettingRow
            title="Notifiche di tutte le identità"
            description={
              pushAllAccounts
                ? 'Il server delle notifiche capisce che le tue identità sono la stessa persona.'
                : 'Ricevi solo le notifiche dell’identità attiva.'
            }
            why="Legare lo stesso endpoint push a più pubkey dice al gateway che quelle identità condividono un dispositivo. È l'unico posto in cui identità separate diventano collegabili da un osservatore esterno."
            exposes={pushAllAccounts}
            control={
              <SettingSwitch
                label="Notifiche di tutte le identità"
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
              Le altre identità cominceranno a notificare dopo che ci sarai passato
              almeno una volta: la registrazione va firmata con la loro chiave.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
