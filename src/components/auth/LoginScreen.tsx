import { useRef, useState, lazy, Suspense } from 'react'
import { copySecretText } from '../../lib/clipboard'
import { qrDataUrl } from '../../lib/qr'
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
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'
import { isDesktop } from '../../lib/desktop/bridge'
import brandIcon from '../../assets/brand-icon.webp'
import type { ReactNode } from 'react'

const DesktopPasskeyLogin = lazy(() =>
  import('../desktop/DesktopPasskeyLogin').then((m) => ({ default: m.DesktopPasskeyLogin })),
)

// Restyle: stesso linguaggio visivo della landing (hero-glow + orbitale tenue,
// pulsanti a gradiente, icone SVG al posto delle emoji). NESSUNA modifica alla
// logica di sicurezza: generazione chiavi, passkey, NIP-46, gate di backup
// forzato e mascheramento nsec restano identici a prima.

// Pulsante primario full-width a gradiente, coerente con la landing.
const BTN_PRIMARY =
  'w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-medium press-scale shadow-violet-md transition ' +
  'bg-gradient-to-br from-primary to-primary-light text-white hover:brightness-110 ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg ' +
  'disabled:opacity-40 disabled:cursor-not-allowed'

const CARD =
  'w-full max-w-md bg-white dark:bg-amoled-surface border border-obsidian-line/80 dark:border-amoled-border ' +
  'rounded-3xl shadow-modal-light dark:shadow-modal-dark p-5 sm:p-8'

const FIELD =
  'w-full px-4 py-3 rounded-xl text-base border border-[#e6dcf7] dark:border-amoled-border ' +
  'bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 ' +
  'placeholder:text-gray-400 dark:placeholder:text-gray-600 ' +
  'focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary'

// Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`).
// In questa schermata i tratti sono tutti grassetto: `Trans` accetta UN solo
// componente per chiave, quindi i pochi `<em>` di prima diventano `<strong>`.
function Forte({ children }: { children: ReactNode }) {
  return <strong>{children}</strong>
}

// Anelli orbitali del logo come motivo di sfondo (tenue in light, marcato in dark).
function OrbitBackdrop() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.12] dark:opacity-50"
      viewBox="0 0 600 500"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <ellipse cx="430" cy="150" rx="230" ry="120" transform="rotate(28 430 150)" stroke="#A855F7" strokeWidth="1" fill="none" />
      <ellipse cx="430" cy="150" rx="230" ry="120" transform="rotate(-30 430 150)" stroke="#A855F7" strokeWidth="1" fill="none" opacity="0.5" />
      <circle cx="430" cy="150" r="3" fill="#A855F7" />
      <circle cx="250" cy="90" r="2.5" fill="#A855F7" opacity="0.6" />
    </svg>
  )
}

// Aiuto contestuale espandibile (#11 onboarding). Usa <details>/<summary> nativi:
// accessibili da tastiera e screen reader senza stato React, e collassano da soli.
// Pensato per chi non conosce Nostr: spiega in 1-2 frasi i termini tecnici senza
// appesantire chi è già esperto (resta chiuso di default).
function HelpDisclosure({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl bg-[#f3eeff] dark:bg-purple-500/[0.06] px-3 py-2">
      <summary className="flex items-center gap-1.5 cursor-pointer list-none text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200">
        <span className="transition-transform group-open:rotate-90" aria-hidden="true">›</span>
        {summary}
      </summary>
      <div className="motion-banner-in mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400 space-y-2">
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
  error?: string | null
  isLoading?: boolean
}

function BackupScreen({ publicKey, privateKey, onConfirm, onBack, error, isLoading }: BackupScreenProps) {
  const { t } = useTranslation()
  const nsec = exportToNsec(privateKey)
  const [nsecVisible, setNsecVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [enrollError, setEnrollError] = useMessaggio()

  // Attiva la passkey (Face ID/impronta) per questa nuova identità, poi entra.
  // Il salvataggio della nsec resta comunque richiesto (la passkey non sostituisce il
  // backup: non si sincronizza fuori dal proprio ecosistema iCloud/Google).
  const handleProtectAndEnter = async () => {
    setEnrollError(null)
    setEnrolling(true)
    try {
      await enrollPasskey(publicKey, 'generated', privateKey)
      onConfirm()
    } catch (e: unknown) {
      setEnrollError(daErrore(e, 'auth.backup.enrollFailed'))
    } finally {
      setEnrolling(false)
    }
  }

  const handleCopy = async () => {
    if (!(await copySecretText(nsec))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className={`motion-modal-in ${CARD} space-y-5`}>
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-1.5 -ml-1.5 touch:p-3 touch:-ml-3 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
          aria-label={t('auth.backup.back')}
        >
          <Icon name="back" className="w-5 h-5" />
        </button>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('auth.backup.title')}</h2>
      </div>

      {/* Indicatore di percorso: la creazione identità è un flusso in 2 passi */}
      <div className="flex items-center gap-2 text-xs font-semibold text-gray-500 dark:text-gray-400">
        {t('auth.backup.step')}
        <span className="flex gap-1" aria-hidden="true">
          <span className="w-5 h-1 rounded-full bg-primary dark:bg-purple-500" />
          <span className="w-5 h-1 rounded-full bg-primary dark:bg-purple-500" />
        </span>
      </div>

      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 px-4 py-3 flex gap-3">
        <Icon name="alert" className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">{t('auth.backup.warning.title')}</p>
          <p className="text-xs text-amber-700 dark:text-amber-400">
            <Trans k="auth.backup.warning.body" code={Forte} />
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {t('auth.backup.label')}
        </label>
        <div className="relative">
          <code className="block w-full bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-xl px-4 py-3 pr-24 text-xs break-all text-red-800 dark:text-red-300 font-mono leading-relaxed select-all">
            {nsecVisible ? nsec : '••••••••••••••••••••••••••••••••••••••••••••••••'}
          </code>
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setNsecVisible(v => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 text-xs rounded-lg hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
              aria-label={nsecVisible ? t('auth.backup.hideKey') : t('auth.backup.showKey')}
            >
              <Icon name={nsecVisible ? 'eyeOff' : 'eye'} className="w-3.5 h-3.5" />
              {nsecVisible ? t('auth.backup.hide') : t('auth.backup.show')}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-xs rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
            >
              <Icon name={copied ? 'check' : 'copy'} className="w-3.5 h-3.5" />
              {copied ? t('auth.backup.copied') : t('auth.backup.copy')}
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
          {t('auth.backup.confirm')}
        </span>
      </label>

      {isPasskeySupported() ? (
        <div className="space-y-2">
          <button
            onClick={handleProtectAndEnter}
            disabled={!confirmed || enrolling || isLoading}
            className={BTN_PRIMARY}
          >
            {enrolling || isLoading ? (
              <>
                <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {t('auth.backup.activating')}
              </>
            ) : (
              <>
                <Icon name="fingerprint" className="w-5 h-5" />
                {t('auth.backup.protect')}
              </>
            )}
          </button>
          <button
            onClick={onConfirm}
            disabled={!confirmed || enrolling || isLoading}
            className="w-full py-2 touch:min-h-11 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('auth.backup.skip')}
          </button>
          {(enrollError || error) && <p role="alert" className="text-xs text-red-500 text-center">{enrollError || error}</p>}
        </div>
      ) : (
        <div className="space-y-2">
          <button
            onClick={onConfirm}
            disabled={!confirmed || isLoading}
            className={BTN_PRIMARY}
          >
            {isLoading ? (
              <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : null}
            {t('auth.backup.enter')}
          </button>
          {error && <p role="alert" className="text-xs text-red-500 text-center">{error}</p>}
        </div>
      )}
    </div>
  )
}

export function LoginScreen() {
  const { t } = useTranslation()
  const setAuth = useAuthStore((s) => s.setAuth)
  const [nsecInput, setNsecInput] = useState('')
  const [nsecVisible, setNsecVisible] = useState(false)
  const [error, setError] = useMessaggio()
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
    setError(null)
    setBiometricLoading(true)
    try {
      // FL-07: la privkey non torna qui — l'ha decifrata e custodita il worker.
      const { pubkey, loginMethod } = await unlockWithPasskey()
      await setAuth({ publicKey: pubkey, loginMethod, keyInWorker: true })
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.biometric.failed'))
    } finally {
      setBiometricLoading(false)
    }
  }

  const handleGenerate = () => {
    const kp = generateKeyPair()
    setPendingAuth(kp)
  }

  // `setAuth` è asincrona e può fallire per davvero (Worker crypto, IndexedDB).
  // Va attesa: senza `await` un rifiuto diventa una unhandled rejection, l'utente
  // resta sulla stessa schermata e non vede nessun motivo.
  const handleConfirmBackup = async () => {
    if (!pendingAuth) return
    setError(null)
    setIsLoading(true)
    try {
      await setAuth({ publicKey: pendingAuth.publicKey, privateKey: pendingAuth.privateKey, loginMethod: 'generated' })
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.error.access'))
    } finally {
      setIsLoading(false)
    }
  }

  const handleCancelBackup = () => {
    setPendingAuth(null)
  }

  const handleImport = async () => {
    let privkey: string
    let pubkey: string
    try {
      privkey = importFromNsec(nsecInput.trim())
      pubkey = privateKeyToPublicKey(privkey)
    } catch {
      setError({ chiave: 'auth.import.invalid' })
      return
    }
    // Da qui in poi la nsec è valida: un errore NON è più colpa di quello che
    // l'utente ha incollato, e dirgli "nsec non valida" lo manderebbe a
    // ricontrollare all'infinito una chiave giusta.
    setError(null)
    setIsLoading(true)
    try {
      await setAuth({ publicKey: pubkey, privateKey: privkey, loginMethod: 'nsec' })
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.error.access'))
    } finally {
      setIsLoading(false)
    }
  }

  const handleExtension = async () => {
    setIsLoading(true)
    try {
      const pubkey = await loginWithExtension()
      await setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip07' })
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.extension.failed'))
    } finally {
      setIsLoading(false)
    }
  }

  // NIP-46, flusso bunker:// (incolla l'URI/NIP-05 del signer).
  const handleConnectBunker = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const pubkey = await connectBunker(bunkerInput)
      await setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip46' })
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.remote.connectFailed'))
    } finally {
      setIsLoading(false)
    }
  }

  // Copia robusta (clipboard API con fallback execCommand) via helper condiviso.
  const copyNip46Uri = async () => {
    if (!nip46Uri) return
    if (!(await copySecretText(nip46Uri))) return
    setCopiedUri(true)
    setTimeout(() => setCopiedUri(false), 2000)
  }

  const nip46AttemptRef = useRef(0)

  const cancelNostrConnect = () => {
    nip46AttemptRef.current += 1
    setNip46Waiting(false)
    setNip46Uri(null)
    setNip46Qr(null)
    setError(null)
  }

  // NIP-46, flusso nostrconnect:// (flectos genera l'URI, il signer si collega).
  const handleNostrConnect = async () => {
    const attempt = ++nip46AttemptRef.current
    setError(null)
    setNip46Waiting(true)
    try {
      const { uri, connected } = startNostrConnect()
      if (nip46AttemptRef.current !== attempt) return
      setNip46Uri(uri)
      try {
        // qrcode caricato on-demand: tenuto fuori dal bundle iniziale del login (#12)
        const qr = await qrDataUrl(uri)
        if (nip46AttemptRef.current === attempt) setNip46Qr(qr)
      } catch { /* QR opzionale */ }
      const pubkey = await connected
      if (nip46AttemptRef.current !== attempt) return
      await setAuth({ publicKey: pubkey, privateKey: null, loginMethod: 'nip46' })
    } catch (e: unknown) {
      if (nip46AttemptRef.current !== attempt) return
      setError(daErrore(e, 'auth.remote.connectFailedNostr'))
      setNip46Uri(null)
      setNip46Qr(null)
    } finally {
      if (nip46AttemptRef.current === attempt) setNip46Waiting(false)
    }
  }

  return (
    // Root SCROLLABILE: #root ha overflow:hidden + 100dvh, quindi senza questo
    // wrapper i contenuti alti (pannello QR nostrconnect) venivano tagliati e
    // non scrollabili su iOS. overflow-y-auto + min-h-full centra i contenuti
    // corti e fa scrollare quelli alti.
    <main
      className="hero-glow h-full overflow-y-auto relative"
      // Safe-area iOS (PWA): non far scorrere il contenuto sotto lo status bar.
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
    >
      <OrbitBackdrop />

      {/* Selettore lingua e toggle tema, accessibili PRE-login: chi non capisce
          l'inglese deve poter cambiare lingua senza dover prima leggere un campo.
          Stesso contenitore e stessa safe-area del tema, così su notch iOS non
          finiscono sotto la status bar. */}
      <div
        className="absolute right-4 z-10 flex items-center gap-2"
        style={{ top: 'calc(1rem + env(safe-area-inset-top))' }}
      >
        <LocaleSwitcher />
        <ThemeToggle />
      </div>

      <div className="relative z-[1] min-h-full flex items-center justify-center gap-10 px-4 pt-16 pb-6 sm:p-4">

      {/* Pannello brand, solo desktop (≥md): riempie lo spazio vuoto e rinforza il
          value-prop al momento dell'accesso. Su mobile resta solo la card. */}
      <aside className="hidden md:flex flex-col gap-7 w-72 shrink-0">
        <div className="flex items-center gap-2.5">
          <img src={brandIcon} alt="" aria-hidden="true" className="w-9 h-9 rounded-xl ring-1 ring-purple-500/25" />
          <span className="font-bold tracking-wide text-gray-900 dark:text-gray-100">FLECTOS</span>
        </div>
        <h2 className="text-3xl font-bold leading-tight text-gray-900 dark:text-gray-100">
          {t('auth.brand.taglineLead')}<br /><span className="text-primary-light">{t('auth.brand.taglineAccent')}</span>
        </h2>
        <ul className="space-y-4">
          <li className="flex items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
            <span className="w-8 h-8 rounded-lg bg-white/70 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center shrink-0"><Icon name="lock" className="w-4 h-4" /></span>
            {t('auth.brand.e2e')}
          </li>
          <li className="flex items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
            <span className="w-8 h-8 rounded-lg bg-white/70 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center shrink-0"><Icon name="network" className="w-4 h-4" /></span>
            {t('auth.brand.noServer')}
          </li>
          <li className="flex items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
            <span className="w-8 h-8 rounded-lg bg-white/70 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center shrink-0"><Icon name="shield" className="w-4 h-4" /></span>
            {t('auth.brand.noPersonal')}
          </li>
        </ul>
      </aside>

      {/* Schermata backup nsec, appare dopo "Genera nuova identità" */}
      {pendingAuth ? (
        <BackupScreen
          publicKey={pendingAuth.publicKey}
          privateKey={pendingAuth.privateKey}
          onConfirm={handleConfirmBackup}
          onBack={handleCancelBackup}
          error={error}
          isLoading={isLoading}
        />
      ) : (
        <div className={`motion-modal-in ${CARD}`}>
          <div className="text-center mb-8">
            <img src={brandIcon} alt="" aria-hidden="true" className="w-16 h-16 mx-auto mb-3 rounded-2xl ring-1 ring-purple-500/25" />
            <h1 className="text-2xl font-bold tracking-wide text-gray-900 dark:text-gray-100">FLECTOS</h1>
            <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">{t('auth.subtitle')}</p>
          </div>

          {/* Onboarding: spiega il modello d'identità a chi non conosce Nostr */}
          <div className="mb-6">
            <HelpDisclosure summary={t('auth.help.summary')}>
              <p>
                <Trans k="auth.help.body" code={Forte} />
              </p>
              <p>
                <Trans k="auth.help.firstTime" code={Forte} />
              </p>
            </HelpDisclosure>
          </div>

          {/* Sblocco Passkey tramite browser (solo app desktop Electron) */}
          {isDesktop() && (
            <Suspense fallback={null}>
              <DesktopPasskeyLogin />
            </Suspense>
          )}

          {/* Sblocco biometrico, solo se c'è almeno una passkey registrata su questo device */}
          {canBiometric && (
            <div className="mb-6 space-y-3">
              <button
                onClick={handleBiometricLogin}
                disabled={biometricLoading}
                className={BTN_PRIMARY}
              >
                {biometricLoading ? (
                  <>
                    <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    {t('auth.biometric.unlocking')}
                  </>
                ) : (
                  <>
                    <Icon name="fingerprint" className="w-5 h-5" />
                    {t('auth.biometric.enter')}
                  </>
                )}
              </button>
              <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
                {t('auth.biometric.orOther')}
                <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
              </div>
            </div>
          )}

          {/* Tab selector */}
          <div className="flex rounded-xl bg-[#f3eeff] dark:bg-amoled-elevated p-1 mb-6 text-sm font-medium">
            {(isDesktop()
              ? (['new', 'import', 'remote'] as const)
              : (['new', 'import', 'extension', 'remote'] as const)
            ).map((id) => (
              <button
                key={id}
                onClick={() => { setTab(id); setError(null); setIsLoading(false) }}
                className={`flex-1 py-1.5 px-1 touch:min-h-11 rounded-lg transition-all ${
                  tab === id
                    ? 'bg-white dark:bg-amoled-surface shadow text-primary dark:text-purple-400'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-300'
                }`}
              >
                {id === 'new' ? t('auth.tab.new') : id === 'import' ? t('auth.tab.import') : id === 'extension' ? t('auth.tab.extension') : t('auth.tab.remote')}
              </button>
            ))}
          </div>

          {/* Contenuto tab */}
          <div key={tab} className="motion-tab-fade">
          {tab === 'new' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                <Trans k="auth.new.body" code={Forte} />
              </p>
              <HelpDisclosure summary={t('auth.new.help.summary')}>
                <p>
                  <Trans k="auth.new.help.body" code={Forte} />
                </p>
                <p>
                  {t('auth.new.help.warning')}
                </p>
              </HelpDisclosure>
              <button onClick={handleGenerate} className={BTN_PRIMARY}>
                <Icon name="plus" className="w-5 h-5" />
                {t('auth.new.generate')}
              </button>
            </div>
          )}

          {tab === 'import' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('auth.import.body')}
              </p>
              <HelpDisclosure summary={t('auth.import.help.summary')}>
                <p>
                  <Trans k="auth.import.help.body" code={Forte} />
                </p>
                <p>
                  {t('auth.import.help.privacy')}
                </p>
              </HelpDisclosure>
              {/* Input nsec con toggle visibilità */}
              <div className="relative">
                <label htmlFor="login-nsec" className="sr-only">{t('auth.import.keyLabel')}</label>
                <input
                  id="login-nsec"
                  type={nsecVisible ? 'text' : 'password'}
                  placeholder={t('auth.import.placeholder')}
                  value={nsecInput}
                  onChange={(e) => { setNsecInput(e.target.value); setError(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && nsecInput.trim()) handleImport() }}
                  className={`${FIELD} pr-12`}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  onClick={() => setNsecVisible(v => !v)}
                  aria-label={nsecVisible ? t('auth.backup.hideKey') : t('auth.backup.showKey')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
                >
                  <Icon name={nsecVisible ? 'eyeOff' : 'eye'} className="w-5 h-5" />
                </button>
              </div>
              <button onClick={handleImport} disabled={!nsecInput.trim() || isLoading} className={BTN_PRIMARY}>
                {isLoading ? t('auth.import.loading') : t('auth.import.submit')}
              </button>
            </div>
          )}

          {tab === 'extension' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('auth.extension.body')}
              </p>
              <HelpDisclosure summary={t('auth.extension.help.summary')}>
                <p>
                  <Trans k="auth.extension.help.body" code={Forte} />
                </p>
                <p>
                  {t('auth.extension.help.advice')}
                </p>
              </HelpDisclosure>
              <button onClick={handleExtension} disabled={isLoading} className={BTN_PRIMARY}>
                {isLoading ? (
                  <>
                    <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    {t('auth.connecting')}
                  </>
                ) : (
                  <>
                    <Icon name="puzzle" className="w-5 h-5" />
                    {t('auth.extension.connect')}
                  </>
                )}
              </button>
            </div>
          )}

          {tab === 'remote' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('auth.remote.body')}
              </p>
              <HelpDisclosure summary={t('auth.remote.help.summary')}>
                <p>
                  <Trans k="auth.remote.help.body" code={Forte} />
                </p>
                <p>
                  <Trans k="auth.remote.help.how" code={Forte} />
                </p>
              </HelpDisclosure>

              {/* Flusso bunker:// (incolla URI o NIP-05) */}
              <div className="space-y-2">
                <label htmlFor="login-bunker" className="sr-only">{t('auth.remote.bunker.label')}</label>
                <input
                  id="login-bunker"
                  type="text"
                  placeholder={t('auth.remote.bunker.placeholder')}
                  value={bunkerInput}
                  onChange={(e) => { setBunkerInput(e.target.value); setError(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && bunkerInput.trim()) handleConnectBunker() }}
                  className={FIELD}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  onClick={handleConnectBunker}
                  disabled={!bunkerInput.trim() || isLoading}
                  className={BTN_PRIMARY}
                >
                  {isLoading ? t('auth.connecting') : t('auth.remote.bunker.connect')}
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
                {t('auth.remote.or')}
                <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
              </div>

              {/* Flusso nostrconnect:// (genera link/QR) */}
              {!nip46Uri ? (
                <button
                  onClick={handleNostrConnect}
                  disabled={nip46Waiting}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 border border-primary text-primary dark:text-purple-400 rounded-xl font-medium hover:bg-primary/5 transition-colors disabled:opacity-50"
                >
                  <Icon name="link" className="w-5 h-5" />
                  {t('auth.remote.generate')}
                </button>
              ) : (
                <div className="space-y-3 text-center">
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t('auth.remote.authorize')}
                  </p>
                  {/* Pulsante principale: su iOS stesso-device apre il signer via deep link */}
                  <a href={nip46Uri} className={BTN_PRIMARY}>
                    {t('auth.remote.openInSigner')}
                  </a>
                  {nip46Qr && (
                    <a href={nip46Uri} className="block">
                      <img src={nip46Qr} alt={t('auth.remote.qrAlt')} className="mx-auto w-44 h-44 rounded-lg bg-white p-2" />
                    </a>
                  )}
                  <button
                    onClick={copyNip46Uri}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
                  >
                    <Icon name={copiedUri ? 'check' : 'copy'} className="w-4 h-4" />
                    {copiedUri ? t('auth.copied') : t('auth.remote.copyCode')}
                  </button>
                  {/* URL selezionabile: ultimo fallback se la copia non funziona */}
                  <code className="block w-full bg-gray-50 dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-lg px-3 py-2 text-xs break-all text-gray-500 dark:text-gray-400 font-mono select-all text-left">
                    {nip46Uri}
                  </code>
                  <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-2 justify-center">
                    <span className="inline-block w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                    {t('auth.remote.waiting')}
                  </p>
                  <button
                    type="button"
                    onClick={cancelNostrConnect}
                    className="w-full py-2 touch:min-h-11 rounded-lg border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                  >
                    {t('auth.profile.cancel')}
                  </button>
                </div>
              )}
            </div>
          )}
          </div>

          {/* Errore con icona e sfondo */}
          {error && (
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 px-4 py-3">
              <Icon name="alert" className="w-5 h-5 shrink-0 text-red-500" />
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            </div>
          )}
        </div>
      )}
      </div>
    </main>
  )
}
