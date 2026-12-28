import { useEffect, useState, type ReactNode } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useTurnOverrideStore } from '../../store/turnOverrideStore'
import { resolveIceServers, clearIceCache, type IceReason } from '../../lib/calls/iceServers'
import { CallsUpgradeModal } from '../calls/CallsUpgradeModal'
import { SettingRow, SettingSwitch, SettingGroup } from './SettingControls'
import { useTranslation } from '../../i18n'
import { Trans } from '../../i18n/Trans'

/** Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`). */
function Bold({ children }: { children: ReactNode }) {
  return <b>{children}</b>
}

// Tab "Chiamate": ricezione, esposizione dell'indirizzo di rete, relay.
//
// I gruppi separano due domande diverse, «chi può raggiungermi» e «cosa scopre
// di me chi ci riesce», che prima stavano in un elenco unico.

export function CallsSection() {
  const { t } = useTranslation()
  const { loginMethod } = useAuthStore()
  const {
    callsEnabled,
    videoCallsEnabled,
    callsAllowFrom,
    callsRelayStrangers,
    callsForceRelay,

    setCallsEnabled,
    setVideoCallsEnabled,
    setCallsAllowFrom,
    setCallsRelayStrangers,
    setCallsForceRelay,
  } = useSettingsStore()

  const [hasRelay, setHasRelay] = useState<boolean | null>(null)
  const [source, setSource] = useState<string>('')
  const [reason, setReason] = useState<IceReason | undefined>(undefined)
  const [upgrade, setUpgrade] = useState(false)
  const [ricarica, setRicarica] = useState(0)
  const [apriTurn, setApriTurn] = useState(false)
  const { url: turnUrl, username: turnUsername, credential: turnCredential, setOverride, clear } =
    useTurnOverrideStore()
  const [form, setForm] = useState({ url: turnUrl, user: turnUsername, cred: turnCredential })
  const [salvato, setSalvato] = useState(false)

  // Sonda la configurazione ICE per sapere se il relay è realmente disponibile:
  // senza un TURN raggiungibile le opzioni che lo usano non hanno effetto, e
  // mostrarle attivabili sarebbe una promessa di privacy che non manteniamo.
  useEffect(() => {
    let annullato = false
    resolveIceServers(loginMethod ?? 'generated', { force: true })
      .then((c) => {
        if (annullato) return
        setHasRelay(c.hasRelay)
        setSource(c.source)
        setReason(c.reason)
      })
      .catch(() => { if (!annullato) setHasRelay(false) })
    return () => { annullato = true }
  }, [loginMethod, turnUrl, ricarica])

  function salvaTurn() {
    if (form.url.trim()) setOverride(form.url, form.user, form.cred)
    else clear()
    clearIceCache()
    setRicarica((n) => n + 1)
    setSalvato(true)
    setTimeout(() => setSalvato(false), 2000)
  }

  const senzaRelay = hasRelay === false
  // Le due opzioni proteggono solo se un relay esiste. Senza, l'indirizzo esce
  // comunque: l'interruttore acceso descrive un'intenzione, non ciò che succede,
  // e la riga va marcata come esposta esattamente come se fosse spento.
  const indirizzoScoperto = callsEnabled && (senzaRelay || (!callsForceRelay && !callsRelayStrangers))

  const motivoRelay =
    reason === 'not_entitled'
      ? t('settings.calls.reason.plan')
      : reason === 'offline' || reason === 'upstream_error'
      ? t('settings.calls.reason.offline')
      : t('settings.calls.reason.none')

  return (
    <div className="space-y-5">

      <SettingGroup title={t('settings.calls.receive.title')}>
        <SettingRow
          title={t('settings.calls.voice.title')}
          description={
            callsEnabled
              ? t('settings.calls.voice.on')
              : t('settings.calls.voice.off')
          }
          why={t('settings.calls.voice.why')}
          control={
            <SettingSwitch label={t('settings.calls.voice.title')} checked={callsEnabled} onChange={setCallsEnabled} />
          }
        />

        <SettingRow
          title={t('settings.calls.video.title')}
          description={
            videoCallsEnabled
              ? t('settings.calls.video.on')
              : t('settings.calls.video.off')
          }
          control={
            <SettingSwitch
              label={t('settings.calls.video.title')}
              checked={videoCallsEnabled}
              disabled={!callsEnabled}
              onChange={setVideoCallsEnabled}
            />
          }
        />

        <SettingRow
          title={t('settings.calls.who.title')}
          description={
            callsAllowFrom === 'contacts'
              ? t('settings.calls.who.contacts')
              : t('settings.calls.who.everyone')
          }
          why={t('settings.calls.who.why')}
          exposes={callsEnabled && callsAllowFrom === 'everyone'}
          control={
            <div className={`flex gap-1.5 shrink-0 ${callsEnabled ? '' : 'opacity-50 pointer-events-none'}`}>
              {([
                ['contacts', t('settings.calls.who.contactsButton')],
                ['everyone', t('settings.calls.who.everyoneButton')],
              ] as const).map(([valore, etichetta]) => (
                <button
                  key={valore}
                  type="button"
                  disabled={!callsEnabled}
                  aria-pressed={callsAllowFrom === valore}
                  onClick={() => setCallsAllowFrom(valore)}
                  className={`min-h-[36px] px-3 rounded-lg text-[13px] transition-colors ${
                    callsAllowFrom === valore
                      ? 'bg-primary/10 text-primary dark:text-purple-300 border border-primary/40 font-semibold'
                      : 'border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400'
                  }`}
                >
                  {etichetta}
                </button>
              ))}
            </div>
          }
        />
      </SettingGroup>

      <SettingGroup
        title={t('settings.calls.address.title')}
        subtitle={t('settings.calls.address.subtitle')}
      >
        <SettingRow
          title={t('settings.calls.hideStrangers.title')}
          description={
            senzaRelay
              // Senza relay questa opzione non sposta nulla, e la descrizione
              // "con i contatti resta diretta" lascerebbe capire che con gli
              // altri non lo è. Lo è.
              ? t('settings.calls.hideStrangers.noRelay')
              : callsRelayStrangers || callsForceRelay
              ? t('settings.calls.hideStrangers.direct')
              : t('settings.calls.hideStrangers.allDirect')
          }
          why={t('settings.calls.hideStrangers.why')}
          exposes={indirizzoScoperto}
          control={
            <SettingSwitch
              label={t('settings.calls.hideStrangers.switch')}
              // Spento quando un relay non c'è: mostrarlo acceso sarebbe una
              // promessa che non manteniamo. La preferenza resta salvata e
              // torna visibile appena il relay diventa disponibile.
              checked={!senzaRelay && (callsRelayStrangers || callsForceRelay)}
              disabled={!callsEnabled || callsForceRelay || senzaRelay}
              onChange={setCallsRelayStrangers}
            />
          }
        />

        <SettingRow
          title={t('settings.calls.hideAlways.title')}
          description={
            callsForceRelay
              ? t('settings.calls.hideAlways.on')
              : t('settings.calls.hideAlways.off')
          }
          control={
            <SettingSwitch
              label={t('settings.calls.hideAlways.switch')}
              checked={callsForceRelay}
              disabled={!callsEnabled || senzaRelay}
              onChange={setCallsForceRelay}
            />
          }
        />

        {senzaRelay && (
          <p className="text-xs text-amber-600 dark:text-amber-400 py-2">{motivoRelay}</p>
        )}
      </SettingGroup>

      <SettingGroup title={t('settings.calls.relay.title')}>
        {senzaRelay && reason === 'not_entitled' ? (
          <div className="py-3 space-y-2">
            <p className="text-xs text-gray-600 dark:text-gray-300">
              <Trans k="settings.calls.upgrade.body" code={Bold} />
            </p>
            <button
              type="button"
              onClick={() => setUpgrade(true)}
              className="w-full min-h-[40px] rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              {t('settings.calls.upgrade.seePlans')}
            </button>
          </div>
        ) : (
          <SettingRow
            title={t('settings.calls.relayInUse.title')}
            description={
              source === 'override'
                ? t('settings.calls.relayInUse.override')
                : source === 'flectos'
                ? t('settings.calls.relayInUse.flectos')
                : t('settings.calls.relayInUse.none')
            }
          />
        )}

        {/* Configurazione da esperti: dietro una riga, non un terzo di schermo
            per tutti. Chi ha un TURN proprio non paga il piano. */}
        <SettingRow
          title={t('settings.calls.turn.title')}
          description={turnUrl || t('settings.calls.turn.none')}
          onClick={() => setApriTurn((v) => !v)}
        />

        {apriTurn && (
          <div className="space-y-2 py-3">
            <input
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder={t('settings.calls.turn.urlPlaceholder')}
              className="w-full px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
            />
            <div className="flex gap-2">
              <input
                value={form.user}
                onChange={(e) => setForm({ ...form, user: e.target.value })}
                placeholder={t('settings.calls.turn.userPlaceholder')}
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
              />
              <input
                value={form.cred}
                onChange={(e) => setForm({ ...form, cred: e.target.value })}
                placeholder={t('settings.calls.turn.passwordPlaceholder')}
                type="password"
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
              />
            </div>
            <button
              type="button"
              onClick={salvaTurn}
              className="w-full min-h-[40px] rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              {salvato ? t('settings.calls.turn.saved') : t('settings.save')}
            </button>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {t('settings.calls.turn.note')}
            </p>
          </div>
        )}
      </SettingGroup>

      {upgrade && (
        <CallsUpgradeModal
          onClose={() => setUpgrade(false)}
          onActivated={() => setRicarica((n) => n + 1)}
        />
      )}
    </div>
  )
}
