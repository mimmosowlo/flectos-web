import { useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import {
  generateKeyPair,
  importFromNsec,
  privateKeyToPublicKey,
  loginWithExtension,
  exportToNsec
} from '../../lib/crypto/keys'
import { ThemeToggle } from '../ui/ThemeToggle'

// Schermata intermedia che forza il salvataggio della nsec prima dell'accesso.
// Visibile solo dopo la generazione di una nuova chiave.
interface BackupScreenProps {
  publicKey: string
  privateKey: string
  onConfirm: () => void
  onBack: () => void
}

function BackupScreen({ publicKey: _pk, privateKey, onConfirm, onBack }: BackupScreenProps) {
  const nsec = exportToNsec(privateKey)
  const [nsecVisible, setNsecVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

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
              className="px-2 py-1 bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 text-[11px] rounded-lg hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
              aria-label={nsecVisible ? 'Nascondi chiave' : 'Mostra chiave'}
            >
              {nsecVisible ? 'Nascondi' : 'Mostra'}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="px-2 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-[11px] rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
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

      <button
        onClick={onConfirm}
        disabled={!confirmed}
        className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary-light transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Entra in Flectos
      </button>
    </div>
  )
}

export function LoginScreen() {
  const setAuth = useAuthStore((s) => s.setAuth)
  const [nsecInput, setNsecInput] = useState('')
  const [nsecVisible, setNsecVisible] = useState(false)
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [tab, setTab] = useState<'new' | 'import' | 'extension'>('new')
  const [pendingAuth, setPendingAuth] = useState<{ publicKey: string; privateKey: string } | null>(null)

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

  return (
    <div className="min-h-full flex items-center justify-center bg-surface dark:bg-amoled-bg p-4 relative">

      {/* Toggle tema — accessibile pre-login */}
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>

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
            <div className="text-5xl mb-3">⚡</div>
            <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">FLECTOS</h1>
            <p className="text-gray-500 dark:text-gray-500 text-sm mt-1">Messaggistica privata, nessun server centrale</p>
          </div>

          {/* Tab selector */}
          <div className="flex rounded-lg bg-gray-100 dark:bg-amoled-elevated p-1 mb-6 text-sm font-medium">
            {(['new', 'import', 'extension'] as const).map((t) => (
              <button
                key={t}
                onClick={() => { setTab(t); setError(''); setIsLoading(false) }}
                className={`flex-1 py-1.5 rounded-md transition-all ${
                  tab === t
                    ? 'bg-white dark:bg-amoled-surface shadow text-primary dark:text-purple-400'
                    : 'text-gray-500 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                {t === 'new' ? 'Nuova chiave' : t === 'import' ? 'Importa nsec' : 'Estensione'}
              </button>
            ))}
          </div>

          {/* Contenuto tab */}
          {tab === 'new' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Genera una nuova coppia di chiavi. Prima di entrare dovrai salvare la chiave privata (nsec) — <strong>non è recuperabile</strong>.
              </p>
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
              {/* Input nsec con toggle visibilità */}
              <div className="relative">
                <input
                  type={nsecVisible ? 'text' : 'password'}
                  placeholder="nsec1..."
                  value={nsecInput}
                  onChange={(e) => { setNsecInput(e.target.value); setError('') }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && nsecInput.trim()) handleImport() }}
                  className="
                    w-full px-4 py-3 pr-12 rounded-xl text-sm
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

          {/* Errore con icona e sfondo */}
          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 px-4 py-3">
              <span className="shrink-0 text-base leading-none">⚠️</span>
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
