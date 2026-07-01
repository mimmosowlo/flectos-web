import { useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import {
  generateKeyPair,
  importFromNsec,
  privateKeyToPublicKey,
  loginWithExtension,
  exportToNsec
} from '../../lib/crypto/keys'
import { connectBunker, startNostrConnect } from '../../lib/nostr/remoteSigner'
import { isPasskeySupported, unlockWithPasskey, enrollPasskey } from '../../lib/auth/passkey'
import { ThemeToggle } from '../ui/ThemeToggle'
import logoSvg from '../../assets/logo.svg'

// Aiuto contestuale espandibile (#11 onboarding). Usa <details>/<summary> nativi:
// accessibili da tastiera e screen reader senza stato React, e collassano da soli.
// Pensato per chi non conosce Nostr: spiega in 1-2 frasi i termini tecnici senza
// appesantire chi è già esperto (resta chiuso di default).
function HelpDisclosure({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg bg-gray-50 dark:bg-amoled-elevated/60 px-3 py-2">
      <summary className="flex items-center gap-1.5 cursor-pointer list-none text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
        <span className="transition-transform group-open:rotate-90" aria-hidden="true">›</span>
        {summary}
      </summary>
      <div className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400 space-y-2">
        {children}
      </div>
    </details>
  )
}

// Schermata intermedia che forza il salvataggio della nsec prima dell'accesso.
// Visibile solo dopo la generazione di una nuova chiave.
interface BackupScreenProps {
  publicKey: string
  privateKey: string
  onConfirm: () => void
  onBack: () => void
}

function BackupScreen({ publicKey, privateKey, onConfirm, onBack }: BackupScreenProps) {
  const nsec = exportToNsec(privateKey)
  const [nsecVisible, setNsecVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [enrollError, setEnrollError] = useState<string | null>(null)

  // Attiva la passkey (Face ID/impronta) per questa nuova identità, poi entra.
  // Il salvataggio della nsec resta comunque richiesto (la passkey non sostituisce il
  // backup: non si sincronizza fuori dal proprio ecosistema iCloud/Google).
  const handleProtectAndEnter = async () => {
    setEnrollError(null)
    setEnrolling(true)
    try {
      await enrollPasskey(publicKey, privateKey, 'generated')
      onConfirm()
    } catch (e: unknown) {
      setEnrollError(e instanceof Error ? e.message : 'Attivazione passkey fallita')
    } finally {
      setEnrolling(false)
    }
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(nsec)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="w-full max-w-md bg-white dark:bg-amoled-surface dark:border dark:border-amoled-border rounded-2xl shadow-lg dark:shadow-none p-8 space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors text-lg leading-none"
          aria-label="Indietro"
        >
          ←
        </button>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Salva la tua chiave privata</h2>
      </div>

      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 px-4 py-3 space-y-1">
        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">⚠️ Attenzione</p>
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Questa chiave non viene salvata sul dispositivo. Se la perdi, <strong>non potrai più accedere ai tuoi messaggi</strong>. Copiala ora in un gestore di password.
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          Chiave privata (nsec)
        </label>
        <div className="relative">
          <code className="block w-full bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-xl px-4 py-3 pr-24 text-xs break-all text-red-800 dark:text-red-300 font-mono leading-relaxed select-all">
            {nsecVisible ? nsec : '••••••••••••••••••••••••••••••••••••••••••••••••'}
          </code>
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setNsecVisible(v => !v)}
              className="px-2 py-1 bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 text-xs rounded-lg hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
              aria-label={nsecVisible ? 'Nascondi chiave' : 'Mostra chiave'}
            >
              {nsecVisible ? 'Nascondi' : 'Mostra'}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="px-2 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-xs rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
            >
              {copied ? '✓ Copiata' : 'Copia'}
            </button>
          </div>
        </div>
      </div>

      <label className="flex items-start gap-3 cursor-pointer select-none group">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={e => setConfirmed(e.target.checked)}
          className="mt-0.5 shrink-0 w-4 h-4 accent-purple-600 cursor-pointer"
        />
        <span className="text-sm text-gray-700 dark:text-gray-300">
          Ho salvato la chiave privata in un posto sicuro e capisco che non è recuperabile.
        </span>
      </label>

      {isPasskeySupported() ? (
        <div className="space-y-2">
          <button
            onClick={handleProtectAndEnter}
            disabled={!confirmed || enrolling}
            className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {enrolling ? (
              <>
                <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Attivazione…
              </>
            ) : (
              <>🔐 Proteggi con biometria (Face ID / impronta) e entra</>
            )}
          </button>
          <button
            onClick={onConfirm}
            disabled={!confirmed || enrolling}
            className="w-full py-2 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Entra senza passkey
          </button>
          {enrollError && <p className="text-xs text-red-500 text-center">{enrollError}</p>}
        </div>
      ) : (
        <button
          onClick={onConfirm}
          disabled={!confirmed}
          className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Entra in Flectos
        </button>
      )}
    </div>
  )
}

export function LoginScreen() {
  const setAuth = useAuthStore((s) => s.setAuth)
  const [nsecInput, setNsecInput] = useState('')
  const [nsecVisible, setNsecVisible] = useState(false)
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [tab, setTab] = useState<'new' | 'import' | 'extension' | 'remote'>('new')
  const [pendingAuth, setPendingAuth] = useState<{ publicKey: string; privateKey: string } | null>(null)
  const [bunkerInput, setBunkerInput] = useState('')
  const [nip46Uri, setNip46Uri] = useState<string | null>(null)
  const [nip46Qr, setNip46Qr] = useState<string | null>(null)
  const [nip46Waiting, setNip46Waiting] = useState(false)
  const [copiedUri, setCopiedUri] = useState(false)
  const [biometricLoading, setBiometricLoading] = useState(false)
  // Sempre visibile dove le passkey sono supportate: la get() discoverable mostra anche
  // le passkey sincronizzate da un altro device (login cross-device via backup NIP-78).
  const canBiometric = isPasskeySupported()

  // Login a sessione fredda: sblocca una nsec protetta da passkey col biometrico.
  const handleBiometricLogin = async () => {
    setError('')
    setBiometricLoading(true)
    try {
      const { pubkey, privkeyHex, loginMethod } = await unlockWithPasskey()
      setAuth({ publicKey: pubkey, privateKey: privkeyHex, loginMethod })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Sblocco biometrico fallito')
    } finally {
      setBiometricLoading(false)
    }
  }

  const handleGenerate = () => {
    const kp = generateKeyPair()
    setPendingAuth(kp)
  }

  const handleConfirmBackup = () => {
    if (!pendingAuth) return
    setAuth({ publicKey: pendingAuth.publicKey, privateKey: pendingAuth.privateKey, loginMethod: 'generated' })
  }

  const handleCancelBackup = () => {
    setPendingAuth(null)
  }

  const handleImport = () => {
    try {
      const privkey = importFromNsec(nsecInput.trim())
      const pubkey = privateKeyToPublicKey(privkey)
      setAuth({ publicKey: pubkey, privateKey: privkey, loginMethod: 'nsec' })
    } catch {
      setError('nsec non valido. Controlla e riprova.')
    }
  }

  const handleExtension = async () => {
    setIsLoading(true)
    try {
      const pubkey = await loginWithExtension()
      setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip07' })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Errore estensione')
    } finally {
      setIsLoading(false)
    }
  }

  // NIP-46 — flusso bunker:// (incolla l'URI/NIP-05 del signer).
  const handleConnectBunker = async () => {
    setIsLoading(true)
    setError('')
    try {
      const pubkey = await connectBunker(bunkerInput)
      setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip46' })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Connessione al signer fallita')
    } finally {
      setIsLoading(false)
    }
  }

  // Copia robusta: clipboard API con fallback execCommand (iOS/WebView dove
  // navigator.clipboard può fallire silenziosamente) + feedback visivo.
  const copyNip46Uri = async () => {
    if (!nip46Uri) return
    try {
      await navigator.clipboard.writeText(nip46Uri)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = nip46Uri
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      try { document.execCommand('copy') } catch { /* fallback non disponibile */ }
      document.body.removeChild(ta)
    }
    setCopiedUri(true)
    setTimeout(() => setCopiedUri(false), 2000)
  }

  // NIP-46 — flusso nostrconnect:// (flectos genera l'URI, il signer si collega).
  const handleNostrConnect = async () => {
    setError('')
    setNip46Waiting(true)
    try {
      const { uri, connected } = startNostrConnect()
      setNip46Uri(uri)
      try {
        // qrcode caricato on-demand: tenuto fuori dal bundle iniziale del login (#12)
        const { default: QRCode } = await import('qrcode')
        setNip46Qr(await QRCode.toDataURL(uri, { width: 240, margin: 1 }))
      } catch { /* QR opzionale */ }
      const pubkey = await connected
      setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip46' })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Connessione nostrconnect fallita')
      setNip46Uri(null)
      setNip46Qr(null)
    } finally {
      setNip46Waiting(false)
    }
  }

  return (
    // Root SCROLLABILE: #root ha overflow:hidden + 100dvh, quindi senza questo
    // wrapper i contenuti alti (pannello QR nostrconnect) venivano tagliati e
    // non scrollabili su iOS. overflow-y-auto + min-h-full centra i contenuti
    // corti e fa scrollare quelli alti.
    <div className="h-full overflow-y-auto bg-surface dark:bg-amoled-bg relative">

      {/* Toggle tema — accessibile pre-login */}
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>

      <div className="min-h-full flex items-center justify-center p-4">

      {/* Schermata backup nsec — appare dopo "Genera nuova identità" */}
      {pendingAuth ? (
        <BackupScreen
          publicKey={pendingAuth.publicKey}
          privateKey={pendingAuth.privateKey}
          onConfirm={handleConfirmBackup}
          onBack={handleCancelBackup}
        />
      ) : (
        <div className="w-full max-w-md bg-white dark:bg-amoled-surface dark:border dark:border-amoled-border rounded-2xl shadow-lg dark:shadow-none p-8">
          <div className="text-center mb-8">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-16 h-16 mx-auto mb-3 rounded-2xl" />
            <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">FLECTOS</h1>
            <p className="text-gray-500 dark:text-gray-500 text-sm mt-1">Messaggistica privata, nessun server centrale</p>
          </div>

          {/* Onboarding: spiega il modello d'identità a chi non conosce Nostr */}
          <div className="mb-6">
            <HelpDisclosure summary="Nuovo su Flectos? Come funziona l'accesso">
              <p>
                Su Flectos non c'è registrazione: niente email, niente numero di telefono.
                La tua identità è una <strong>chiave crittografica</strong> che vive sul tuo
                dispositivo. La chiave <em>pubblica</em> (npub) è come il tuo indirizzo, da
                condividere; la chiave <em>privata</em> (nsec) è la password segreta che apre
                il tuo account — non condividerla con nessuno.
              </p>
              <p>
                Se è la prima volta scegli <strong>Nuova</strong> e generi le chiavi in un
                istante. Se hai già un'identità Nostr, usa una delle altre opzioni qui sotto.
              </p>
            </HelpDisclosure>
          </div>

          {/* Sblocco biometrico — solo se c'è almeno una passkey registrata su questo device */}
          {canBiometric && (
            <div className="mb-6 space-y-3">
              <button
                onClick={handleBiometricLogin}
                disabled={biometricLoading}
                className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {biometricLoading ? (
                  <>
                    <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Sblocco…
                  </>
                ) : (
                  <>🔑 Entra con passkey</>
                )}
              </button>
              <div className="text-center text-xs text-gray-400 dark:text-gray-600">oppure accedi con un altro metodo</div>
            </div>
          )}

          {/* Tab selector */}
          <div className="flex rounded-lg bg-gray-100 dark:bg-amoled-elevated p-1 mb-6 text-sm font-medium">
            {(['new', 'import', 'extension', 'remote'] as const).map((t) => (
              <button
                key={t}
                onClick={() => { setTab(t); setError(''); setIsLoading(false) }}
                className={`flex-1 py-1.5 px-1 rounded-md transition-all ${
                  tab === t
                    ? 'bg-white dark:bg-amoled-surface shadow text-primary dark:text-purple-400'
                    : 'text-gray-500 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                {t === 'new' ? 'Nuova' : t === 'import' ? 'nsec' : t === 'extension' ? 'Estensione' : 'Remoto'}
              </button>
            ))}
          </div>

          {/* Contenuto tab */}
          {tab === 'new' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Genera una nuova coppia di chiavi. Prima di entrare dovrai salvare la chiave privata (nsec) — <strong>non è recuperabile</strong>.
              </p>
              <HelpDisclosure summary="Cosa significa “coppia di chiavi”?">
                <p>
                  Flectos crea due chiavi legate tra loro: <strong>npub</strong> (pubblica, il
                  tuo identificativo da condividere) e <strong>nsec</strong> (privata, segreta).
                </p>
                <p>
                  Nessuno può recuperarle per te: se perdi la nsec perdi l'accesso ai messaggi.
                  Per questo, subito dopo, ti chiediamo di salvarla in un gestore di password.
                </p>
              </HelpDisclosure>
              <button
                onClick={handleGenerate}
                className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors"
              >
                Genera nuova identità
              </button>
            </div>
          )}

          {tab === 'import' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Hai già un'identità Nostr? Incolla la tua chiave privata (nsec) per accedere.
              </p>
              <HelpDisclosure summary="Cos'è la nsec? È sicuro incollarla qui?">
                <p>
                  La <strong>nsec</strong> è la tua chiave privata, quella che inizia con
                  “nsec1…”. Equivale alla password del tuo account Nostr.
                </p>
                <p>
                  Resta solo sul tuo dispositivo e non viene inviata a nessun server. Incollala
                  solo su siti di cui ti fidi: chiunque la ottenga può impersonarti. Se preferisci
                  non digitarla, usa un'estensione o un signer remoto (tab “Estensione” e “Remoto”).
                </p>
              </HelpDisclosure>
              {/* Input nsec con toggle visibilità */}
              <div className="relative">
                <label htmlFor="login-nsec" className="sr-only">Chiave privata (nsec)</label>
                <input
                  id="login-nsec"
                  type={nsecVisible ? 'text' : 'password'}
                  placeholder="nsec1..."
                  value={nsecInput}
                  onChange={(e) => { setNsecInput(e.target.value); setError('') }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && nsecInput.trim()) handleImport() }}
                  className="
                    w-full px-4 py-3 pr-12 rounded-xl text-base
                    border border-gray-200 dark:border-amoled-border
                    bg-white dark:bg-amoled-elevated
                    text-gray-900 dark:text-gray-100
                    placeholder:text-gray-400 dark:placeholder:text-gray-600
                    focus:outline-none focus:ring-2 focus:ring-primary
                  "
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  onClick={() => setNsecVisible(v => !v)}
                  tabIndex={-1}
                  aria-label={nsecVisible ? 'Nascondi chiave' : 'Mostra chiave'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-base transition-colors"
                >
                  {nsecVisible ? '🙈' : '👁️'}
                </button>
              </div>
              <button
                onClick={handleImport}
                disabled={!nsecInput.trim()}
                className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-50"
              >
                Accedi
              </button>
            </div>
          )}

          {tab === 'extension' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Usa Alby, nos2x o un'altra estensione NIP-07. La chiave privata non entra mai nell'app.
              </p>
              <HelpDisclosure summary="Cos'è un'estensione NIP-07?">
                <p>
                  È un componente aggiuntivo del browser (es. <strong>Alby</strong> o
                  <strong> nos2x</strong>) che custodisce la tua chiave e firma gli accessi al
                  posto tuo.
                </p>
                <p>
                  Il vantaggio: la chiave privata resta nell'estensione e Flectos non la vede
                  mai. È il metodo consigliato su desktop se hai già un'estensione installata.
                </p>
              </HelpDisclosure>
              <button
                onClick={handleExtension}
                disabled={isLoading}
                className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-70"
              >
                {isLoading ? (
                  <span className="flex items-center gap-2 justify-center">
                    <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Connessione…
                  </span>
                ) : 'Connetti estensione'}
              </button>
            </div>
          )}

          {tab === 'remote' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Firma da remoto con un signer NIP-46 (nsec.app, Amber, nsecbunker…). La chiave privata resta nel signer. L'affidabilità dipende dal signer: alcuni (es. nsec.app) possono essere intermittenti. Su iOS web valuta lo sblocco con passkey.
              </p>
              <HelpDisclosure summary="Cos'è un signer remoto (NIP-46)?">
                <p>
                  Un <strong>signer</strong> è un'app o un servizio (es. <strong>Amber</strong> su
                  Android, <strong>nsec.app</strong> sul web) che conserva la tua chiave e
                  approva gli accessi da remoto. Flectos non vede mai la chiave.
                </p>
                <p>
                  Hai due modi: incollare il codice <strong>bunker://</strong> (o un indirizzo
                  tipo nome@dominio) fornito dal signer, oppure generare un codice
                  <strong> nostrconnect</strong> qui e autorizzarlo dal signer.
                </p>
              </HelpDisclosure>

              {/* Flusso bunker:// (incolla URI o NIP-05) */}
              <div className="space-y-2">
                <label htmlFor="login-bunker" className="sr-only">URI bunker o indirizzo NIP-05 del signer</label>
                <input
                  id="login-bunker"
                  type="text"
                  placeholder="bunker://… oppure nome@dominio"
                  value={bunkerInput}
                  onChange={(e) => { setBunkerInput(e.target.value); setError('') }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && bunkerInput.trim()) handleConnectBunker() }}
                  className="
                    w-full px-4 py-3 rounded-xl text-base
                    border border-gray-200 dark:border-amoled-border
                    bg-white dark:bg-amoled-elevated
                    text-gray-900 dark:text-gray-100
                    placeholder:text-gray-400 dark:placeholder:text-gray-600
                    focus:outline-none focus:ring-2 focus:ring-primary
                  "
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  onClick={handleConnectBunker}
                  disabled={!bunkerInput.trim() || isLoading}
                  className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-50"
                >
                  {isLoading ? 'Connessione…' : 'Connetti con bunker'}
                </button>
              </div>

              <div className="text-center text-xs text-gray-400 dark:text-gray-600">oppure</div>

              {/* Flusso nostrconnect:// (genera link/QR) */}
              {!nip46Uri ? (
                <button
                  onClick={handleNostrConnect}
                  disabled={nip46Waiting}
                  className="w-full py-3 border border-primary text-primary dark:text-purple-400 rounded-xl font-medium hover:bg-primary/5 transition-colors disabled:opacity-50"
                >
                  Genera codice nostrconnect
                </button>
              ) : (
                <div className="space-y-3 text-center">
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Autorizza nel tuo signer. Sullo stesso telefono usa il pulsante; da un altro dispositivo inquadra il QR.
                  </p>
                  {/* Pulsante principale: su iOS stesso-device apre il signer via deep link */}
                  <a
                    href={nip46Uri}
                    className="block w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors"
                  >
                    Apri nel signer
                  </a>
                  {nip46Qr && (
                    <a href={nip46Uri} className="block">
                      <img src={nip46Qr} alt="QR nostrconnect" className="mx-auto w-44 h-44 rounded-lg bg-white p-2" />
                    </a>
                  )}
                  <button
                    onClick={copyNip46Uri}
                    className="w-full py-2 bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
                  >
                    {copiedUri ? '✓ Copiato' : 'Copia codice'}
                  </button>
                  {/* URL selezionabile: ultimo fallback se la copia non funziona */}
                  <code className="block w-full bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-lg px-3 py-2 text-xs break-all text-gray-500 dark:text-gray-400 font-mono select-all text-left">
                    {nip46Uri}
                  </code>
                  <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-2 justify-center">
                    <span className="inline-block w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                    In attesa del signer…
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Errore con icona e sfondo */}
          {error && (
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 px-4 py-3">
              <span className="shrink-0 text-base leading-none">⚠️</span>
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  )
}
