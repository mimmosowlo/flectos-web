import { useEffect, useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useTurnOverrideStore } from '../../store/turnOverrideStore'
import { resolveIceServers, clearIceCache, type IceReason } from '../../lib/calls/iceServers'
import { CallsUpgradeModal } from '../calls/CallsUpgradeModal'
import { SettingRow, SettingSwitch, SettingGroup } from './SettingControls'

// Tab "Chiamate": ricezione, esposizione dell'indirizzo di rete, relay.
//
// I gruppi separano due domande diverse — «chi può raggiungermi» e «cosa scopre
// di me chi ci riesce» — che prima stavano in un elenco unico.

export function CallsSection() {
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
      ? 'Richiede il piano Chiamate, oppure un tuo server TURN.'
      : reason === 'offline' || reason === 'upstream_error'
      ? 'Server relay non raggiungibile in questo momento.'
      : 'Nessun server relay configurato su questo ambiente.'

  return (
    <div className="space-y-5">

      <SettingGroup title="Ricevere chiamate">
        <SettingRow
          title="Chiamate vocali"
          description={
            callsEnabled
              ? 'Il tuo dispositivo può squillare.'
              : 'Le chiamate in arrivo vengono ignorate senza alcuna risposta.'
          }
          why="Da spente non parte nemmeno un rifiuto: chi ti chiama non riceve niente, quindi non può dedurre che sei online. È la ragione per cui il rifiuto silenzioso è diverso dal rifiuto esplicito."
          control={
            <SettingSwitch label="Chiamate vocali" checked={callsEnabled} onChange={setCallsEnabled} />
          }
        />

        <SettingRow
          title="Videochiamate"
          description={
            videoCallsEnabled
              ? 'Puoi avviare e ricevere video.'
              : 'La fotocamera non viene mai richiesta. Chi ti chiama in video ti raggiunge come chiamata vocale.'
          }
          control={
            <SettingSwitch
              label="Videochiamate"
              checked={videoCallsEnabled}
              disabled={!callsEnabled}
              onChange={setVideoCallsEnabled}
            />
          }
        />

        <SettingRow
          title="Chi può chiamarti"
          description={
            callsAllowFrom === 'contacts'
              ? 'Le chiamate da chi non è in rubrica vengono ignorate in silenzio.'
              : 'Chiunque conosca la tua chiave pubblica può far squillare il tuo dispositivo.'
          }
          why="Poter far squillare un dispositivo è già un'informazione: da una risposta rapida o da un rifiuto si capisce che quella persona è online e sveglia. Con «solo rubrica» gli sconosciuti non ricevono nulla, nemmeno un rifiuto."
          exposes={callsEnabled && callsAllowFrom === 'everyone'}
          control={
            <div className={`flex gap-1.5 shrink-0 ${callsEnabled ? '' : 'opacity-50 pointer-events-none'}`}>
              {([
                ['contacts', 'Rubrica'],
                ['everyone', 'Chiunque'],
              ] as const).map(([valore, etichetta]) => (
                <button
                  key={valore}
                  type="button"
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
        title="Il tuo indirizzo di rete"
        subtitle="Chiamare qualcuno gli rivela dove sei — anche l'indirizzo nella tua rete locale — a meno che la chiamata non passi da un relay."
      >
        <SettingRow
          title="Nascondilo a chi non è in rubrica"
          description={
            senzaRelay
              // Senza relay questa opzione non sposta nulla, e la descrizione
              // "con i contatti resta diretta" lascerebbe capire che con gli
              // altri non lo è. Lo è.
              ? 'Nessun relay disponibile: tutte le chiamate sono dirette.'
              : callsRelayStrangers || callsForceRelay
              ? 'Con i contatti salvati resta la connessione diretta, più veloce.'
              : 'Tutte le chiamate sono dirette.'
          }
          why="L'indirizzo esce nel momento in cui chiami, prima ancora che l'altro risponda, e non si può richiamare indietro. Averlo automatico verso gli sconosciuti evita di doversene ricordare ogni volta. Senza un relay disponibile l'opzione non ha effetto: la chiamata parte comunque, ma in diretta."
          exposes={indirizzoScoperto}
          control={
            <SettingSwitch
              label="Nascondi il mio indirizzo a chi non è in rubrica"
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
          title="Nascondilo sempre"
          description={
            callsForceRelay
              ? 'Anche con i contatti salvati. Connessione un po’ più lenta.'
              : 'Con i contatti salvati la connessione resta diretta.'
          }
          control={
            <SettingSwitch
              label="Nascondi sempre il mio indirizzo"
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

      <SettingGroup title="Relay">
        {senzaRelay && reason === 'not_entitled' ? (
          <div className="py-3 space-y-2">
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Le chiamate funzionano già. Con il piano <b>Chiamate</b> sblocchi il relay Flectos: si
              agganciano anche dietro le reti più chiuse, e puoi nascondere il tuo indirizzo.
            </p>
            <button
              type="button"
              onClick={() => setUpgrade(true)}
              className="w-full min-h-[40px] rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              Vedi i piani
            </button>
          </div>
        ) : (
          <SettingRow
            title="Relay in uso"
            description={
              source === 'override'
                ? 'Il tuo server TURN.'
                : source === 'flectos'
                ? 'Relay Flectos.'
                : 'Nessuno — solo STUN.'
            }
          />
        )}

        {/* Configurazione da esperti: dietro una riga, non un terzo di schermo
            per tutti. Chi ha un TURN proprio non paga il piano. */}
        <SettingRow
          title="Server TURN personale"
          description={turnUrl || 'Nessuno — si usa il relay di Flectos.'}
          onClick={() => setApriTurn((v) => !v)}
        />

        {apriTurn && (
          <div className="space-y-2 py-3">
            <input
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder="turns:esempio.com:5349"
              className="w-full px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
            />
            <div className="flex gap-2">
              <input
                value={form.user}
                onChange={(e) => setForm({ ...form, user: e.target.value })}
                placeholder="utente"
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
              />
              <input
                value={form.cred}
                onChange={(e) => setForm({ ...form, cred: e.target.value })}
                placeholder="password"
                type="password"
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border outline-none focus:border-primary text-gray-900 dark:text-gray-100"
              />
            </div>
            <button
              type="button"
              onClick={salvaTurn}
              className="w-full min-h-[40px] rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              {salvato ? 'Salvato!' : 'Salva'}
            </button>
            <p className="text-[11px] text-gray-400 dark:text-gray-600">
              Il server relay vede con chi parli e per quanto, mai il contenuto: audio e video sono
              cifrati end-to-end. Le credenziali restano su questo dispositivo.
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
