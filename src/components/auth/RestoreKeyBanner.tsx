import { useState, useRef, useEffect } from 'react'
import { useAuthStore } from '../../store/authStore'
import { nip19, getPublicKey } from 'nostr-tools'
import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js'
import { hasPasskey, isPasskeySupported, unlockWithPasskey } from '../../lib/auth/passkey'
import { Icon } from '../ui/Icon'

function derivePublicKey(privkeyHex: string): string {
  return getPublicKey(hexToBytes(privkeyHex))
}

export function RestoreKeyBanner() {
  const { publicKey, loginMethod, restorePrivateKey, logout } = useAuthStore()
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [unlocking, setUnlocking] = useState(false)

  const canBiometric = isPasskeySupported() && hasPasskey(publicKey)

  const dialogRef = useRef<HTMLDivElement>(null)
  const biometricBtnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Focus iniziale: biometria se disponibile (più sicura e rapida su mobile),
  // altrimenti il campo chiave.
  useEffect(() => {
    if (canBiometric) biometricBtnRef.current?.focus()
    else inputRef.current?.focus()
  }, [canBiometric])

  // Dialog accessibile: il focus resta intrappolato dentro la modale (Tab/Shift+Tab
  // ciclano sugli elementi interni, niente fuga dietro al backdrop per tastiera e
  // screen reader). Escape NON chiude: la chiave è necessaria per usare l'app;
  // la via d'uscita esplicita è il bottone "Esci e cambia identità".
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
    const root = dialogRef.current
    if (!root) return
    const focusable = root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const handleBiometric = async () => {
    setError(null)
    setUnlocking(true)
    try {
      const { pubkey, privkeyHex } = await unlockWithPasskey()
      if (pubkey !== publicKey) throw new Error("La passkey sblocca un'altra identità")
      await restorePrivateKey(privkeyHex)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Sblocco biometrico fallito')
    } finally {
      setUnlocking(false)
    }
  }

  const handleRestore = async () => {
    setError(null)
    try {
      let privkeyHex: string

      if (input.startsWith('nsec')) {
        const decoded = nip19.decode(input)
        if (decoded.type !== 'nsec') throw new Error('Formato non valido')
        const bytes = decoded.data as Uint8Array
        if (bytes.length !== 32) throw new Error('Chiave corrotta (lunghezza errata)')
        privkeyHex = bytesToHex(bytes)
      } else if (/^[0-9a-fA-F]{64}$/.test(input)) {
        privkeyHex = input.toLowerCase()
      } else {
        throw new Error('Inserisci una nsec valida o una chiave hex a 64 caratteri')
      }

      // Verifica che la chiave corrisponda alla pubkey salvata
      const derivedPubkey = derivePublicKey(privkeyHex)
      if (derivedPubkey !== publicKey) {
        throw new Error("Chiave errata: non corrisponde all'identità salvata")
      }

      // Attesa: `restorePrivateKey` apre il Worker crypto e il DB dell'identità,
      // e può fallire. Senza `await` il rifiuto spariva e il pannello restava lì
      // a richiedere la stessa chiave, senza dire niente.
      await restorePrivateKey(privkeyHex)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Errore sconosciuto')
    }
  }

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-key-title"
        aria-describedby="restore-key-desc"
        onKeyDown={handleKeyDown}
        className="w-full max-w-sm bg-white dark:bg-amoled-surface rounded-2xl shadow-2xl p-6 space-y-4 border border-gray-200 dark:border-amoled-border"
      >
        <div className="flex items-start gap-3">
          <span className="text-primary dark:text-purple-300 shrink-0" aria-hidden="true"><Icon name="key" className="w-6 h-6" /></span>
          <div>
            <h2 id="restore-key-title" className="font-semibold text-gray-900 dark:text-gray-100">Reinserisci la chiave privata</h2>
            <p id="restore-key-desc" className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              Per ricevere i messaggi è necessaria la tua chiave privata.
              Non viene mai salvata su disco — va reinserita ad ogni apertura.
            </p>
          </div>
        </div>

        {canBiometric && (
          <div className="space-y-2">
            <button
              ref={biometricBtnRef}
              onClick={handleBiometric}
              disabled={unlocking}
              className="w-full py-2.5 bg-gradient-to-br from-primary-light to-purple-500 hover:brightness-110 disabled:opacity-50 text-white dark:text-amoled-bg rounded-xl text-sm font-medium transition flex items-center justify-center gap-2"
            >
              {unlocking ? (
                <>
                  <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Sblocco…
                </>
              ) : (
                <><Icon name="fingerprint" className="w-4 h-4" /> Sblocca con biometria</>
              )}
            </button>
            <div className="text-center text-xs text-gray-400 dark:text-gray-600">oppure reinserisci la chiave</div>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="restore-key-input" className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wide">
            {loginMethod === 'nsec' ? 'Chiave nsec' : 'Chiave nsec o hex'}
          </label>
          <input
            id="restore-key-input"
            ref={inputRef}
            type="password"
            value={input}
            onChange={(e) => { setInput(e.target.value); setError(null) }}
            onKeyDown={(e) => e.key === 'Enter' && handleRestore()}
            placeholder="nsec1..."
            aria-invalid={!!error}
            aria-describedby={error ? 'restore-key-error' : undefined}
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
          {error && (
            <p id="restore-key-error" role="alert" className="text-xs text-red-500 dark:text-red-400">{error}</p>
          )}
        </div>

        <button
          onClick={handleRestore}
          disabled={!input.trim()}
          className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-medium transition-colors"
        >
          Sblocca e ricevi messaggi
        </button>

        <button
          onClick={logout}
          className="w-full py-2 text-gray-400 dark:text-gray-500 text-sm hover:text-red-500 transition-colors"
        >
          Esci e cambia identità
        </button>
      </div>
    </div>
  )
}
