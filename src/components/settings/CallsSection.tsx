import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { resolveIceServers, clearIceCache, type IceReason } from '../../lib/calls/iceServers'
import { CallsUpgradeModal } from '../calls/CallsUpgradeModal'

// Sezione "Chiamate": interruttore generale, modalità sempre-relay, TURN proprio.

export function CallsSection() {
  const { loginMethod } = useAuthStore()
  const {
    callsEnabled,
    videoCallsEnabled,
    callsAllowFrom,
    callsRelayStrangers,
    callsForceRelay,
    turnUrl,
    turnUsername,
    turnCredential,
    setCallsEnabled,
    setVideoCallsEnabled,
    setCallsAllowFrom,
    setCallsRelayStrangers,
    setCallsForceRelay,
    setTurnOverride,
    clearTurnOverride,
  } = useSettingsStore()

  const [hasRelay, setHasRelay] = useState<boolean | null>(null)
  const [source, setSource] = useState<string>('')
  const [reason, setReason] = useState<IceReason | undefined>(undefined)
  const [upgrade, setUpgrade] = useState(false)
  const [ricarica, setRicarica] = useState(0)
  const [form, setForm] = useState({ url: turnUrl, user: turnUsername, cred: turnCredential })
  const [salvato, setSalvato] = useState(false)

  // Sonda la configurazione ICE per sapere se "sempre relay" è realmente
  // disponibile: senza un TURN raggiungibile il toggle non avrebbe effetto, e
  // mostrarlo attivabile sarebbe una promessa di privacy che non manteniamo.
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
    if (form.url.trim()) setTurnOverride(form.url, form.user, form.cred)
    else clearTurnOverride()
    clearIceCache()
    setSalvato(true)
    setTimeout(() => setSalvato(false), 2000)
  }

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="phone" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Chiamate</span>
      </h3>

      <div className="space-y-4">
        <label className="flex items-start justify-between gap-3 cursor-pointer">
          <span className="min-w-0">
            <span className="block text-sm text-gray-700 dark:text-gray-300">Chiamate vocali</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Disattivate finché non le accendi. Da spente, le chiamate in arrivo vengono ignorate
              senza alcuna risposta: nessuno può far squillare il tuo dispositivo, e quindi nessuno
              può usare una chiamata per scoprire se sei online.
            </span>
          </span>
          <input
            type="checkbox"
            checked={callsEnabled}
            onChange={(e) => setCallsEnabled(e.target.checked)}
            className="mt-0.5 shrink-0 w-4 h-4 accent-primary"
          />
        </label>

        <label className={`flex items-start justify-between gap-3 pl-4 ${callsEnabled ? 'cursor-pointer' : 'opacity-50'}`}>
          <span className="min-w-0">
            <span className="block text-sm text-gray-700 dark:text-gray-300">Videochiamate</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Da spente la fotocamera non viene mai richiesta. Chi ti chiama in video ti raggiunge
              lo stesso, ma come chiamata vocale.
            </span>
          </span>
          <input
            type="checkbox"
            checked={videoCallsEnabled}
            disabled={!callsEnabled}
            onChange={(e) => setVideoCallsEnabled(e.target.checked)}
            className="mt-0.5 shrink-0 w-4 h-4 accent-primary"
          />
        </label>

        <div className={`space-y-1.5 ${callsEnabled ? '' : 'opacity-50'}`}>
          <p className="text-sm text-gray-700 dark:text-gray-300">Chi può chiamarti</p>
          <div className="flex gap-2">
            {([
              ['contacts', 'Solo rubrica'],
              ['everyone', 'Chiunque'],
            ] as const).map(([valore, etichetta]) => (
              <button
                key={valore}
                disabled={!callsEnabled}
                onClick={() => setCallsAllowFrom(valore)}
                className={`flex-1 py-1.5 rounded-xl text-sm transition-colors ${
                  callsAllowFrom === valore
                    ? 'bg-primary/10 text-primary dark:text-purple-300 border border-primary/40'
                    : 'border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                }`}
              >
                {etichetta}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Con "Chiunque", chi conosce la tua chiave pubblica può far squillare il tuo
            dispositivo — e capire dalla risposta se sei online. Le chiamate da chi non è in
            rubrica vengono ignorate in silenzio, senza avvisare chi chiama.
          </p>
        </div>

        <label className={`flex items-start justify-between gap-3 ${callsEnabled && !callsForceRelay ? 'cursor-pointer' : 'opacity-50'}`}>
          <span className="min-w-0">
            <span className="block text-sm text-gray-700 dark:text-gray-300">
              Nascondi il mio indirizzo a chi non è in rubrica
            </span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Le chiamate verso chi non hai salvato passano dal relay, senza che tu debba
              ricordartene ogni volta. Con i contatti salvati resta la connessione diretta, più
              veloce. Spegnendolo, tutte le chiamate sono dirette.
            </span>
            {callsForceRelay && (
              <span className="block text-xs text-gray-400 dark:text-gray-600 mt-1">
                Incluso in "instrada sempre via relay", che è attivo.
              </span>
            )}
            {!callsForceRelay && callsRelayStrangers && hasRelay === false && (
              <span className="block text-xs text-amber-600 dark:text-amber-400 mt-1">
                Senza un relay disponibile questa opzione non ha effetto: le chiamate agli
                sconosciuti partono comunque, ma in diretta.
              </span>
            )}
          </span>
          <input
            type="checkbox"
            checked={callsRelayStrangers || callsForceRelay}
            disabled={!callsEnabled || callsForceRelay}
            onChange={(e) => setCallsRelayStrangers(e.target.checked)}
            className="mt-0.5 shrink-0 w-4 h-4 accent-primary"
          />
        </label>

        {/* Il relay non è attivo perché manca il piano: qui si propone
            l'acquisto invece di lasciare un toggle grigio senza spiegazione. */}
        {hasRelay === false && reason === 'not_entitled' && (
          <div className="rounded-xl border border-primary/30 dark:border-purple-500/30 bg-primary/5 dark:bg-purple-500/10 p-3 space-y-2">
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Le chiamate funzionano già. Con il piano <b>Chiamate</b> sblocchi il relay Flectos:
              si agganciano anche dietro le reti più chiuse, e puoi nascondere il tuo indirizzo IP
              al contatto.
            </p>
            <button
              onClick={() => setUpgrade(true)}
              className="w-full py-1.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              Vedi i piani
            </button>
          </div>
        )}

        <label className={`flex items-start justify-between gap-3 ${hasRelay === false ? 'opacity-50' : 'cursor-pointer'}`}>
          <span className="min-w-0">
            <span className="block text-sm text-gray-700 dark:text-gray-300">Instrada sempre via relay</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Il contenuto della chiamata è sempre cifrato end-to-end. Questa opzione nasconde in
              più il tuo indirizzo IP al contatto, facendo passare l'audio e il video da un server
              TURN. In cambio la connessione è un po' più lenta.
            </span>
            {hasRelay === false && (
              <span className="block text-xs text-amber-600 dark:text-amber-400 mt-1">
                {reason === 'not_entitled'
                  ? 'Richiede il piano Chiamate, oppure un tuo server TURN qui sotto.'
                  : reason === 'offline' || reason === 'upstream_error'
                  ? 'Server relay non raggiungibile in questo momento. Riprova più tardi.'
                  : 'Nessun server relay configurato su questo ambiente.'}
              </span>
            )}
          </span>
          <input
            type="checkbox"
            checked={callsForceRelay}
            disabled={hasRelay === false}
            onChange={(e) => setCallsForceRelay(e.target.checked)}
            className="mt-0.5 shrink-0 w-4 h-4 accent-primary"
          />
        </label>

        <div className="space-y-2">
          <p className="text-xs font-medium text-gray-600 dark:text-gray-400">Server TURN personale</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Lascia vuoto per usare quello di Flectos. Il server TURN vede con chi parli e per
            quanto, mai il contenuto.
            {source && (
              <span className="block mt-1 text-gray-400 dark:text-gray-600">
                In uso: {source === 'override' ? 'il tuo server' : source === 'flectos' ? 'relay Flectos' : 'solo STUN (nessun relay)'}
              </span>
            )}
          </p>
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
            onClick={salvaTurn}
            className="w-full py-1.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
          >
            {salvato ? 'Salvato!' : 'Salva server TURN'}
          </button>
          <p className="text-[11px] text-gray-400 dark:text-gray-600">
            Le credenziali TURN restano su questo dispositivo, in chiaro come gli altri server
            configurabili. Danno accesso solo alla banda del tuo server, mai ai tuoi dati.
          </p>
        </div>
      </div>

      {upgrade && (
        <CallsUpgradeModal
          onClose={() => setUpgrade(false)}
          onActivated={() => setRicarica((n) => n + 1)}
        />
      )}
    </div>
  )
}
