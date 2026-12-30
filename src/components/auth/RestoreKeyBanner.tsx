import { useState, useRef, useEffect } from 'react'
import { useAuthStore } from '../../store/authStore'
import { nip19, getPublicKey } from 'nostr-tools'
import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js'
import { hasPasskey, isPasskeySupported, unlockWithPasskeyFor } from '../../lib/auth/passkey'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { useDialogFocus } from '../ui/useDialogFocus'

function derivePublicKey(privkeyHex: string): string {
  return getPublicKey(hexToBytes(privkeyHex))
}

export function RestoreKeyBanner() {
  const { t } = useTranslation()
  const { publicKey, loginMethod, restorePrivateKey, restoreKeyFromWorker, logout } = useAuthStore()
  const [input, setInput] = useState('')
  const [error, setError] = useMessaggio()
  const [unlocking, setUnlocking] = useState(false)

  const canBiometric = isPasskeySupported() && hasPasskey(publicKey)

  const dialogRef = useRef<HTMLDivElement>(null)
  const biometricBtnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Dialog accessibile (useDialogFocus): il focus resta intrappolato dentro la
  // modale (Tab/Shift+Tab ciclano sugli elementi interni, niente fuga dietro al
  // backdrop per tastiera e screen reader). Escape NON chiude: la chiave è
  // necessaria per usare l'app; la via d'uscita esplicita è il bottone "Esci e
  // cambia identità". Dichiarato PRIMA del focus iniziale qui sotto, così
  // ricorda dov'era il focus prima dell'apertura e ce lo riporta alla chiusura.
  useDialogFocus(dialogRef)

  // Focus iniziale: biometria se disponibile (più sicura e rapida su mobile),
  // altrimenti il campo chiave.
  useEffect(() => {
    if (canBiometric) biometricBtnRef.current?.focus()
    else inputRef.current?.focus()
  }, [canBiometric])

  const handleBiometric = async () => {
    setError(null)
    setUnlocking(true)
    try {
      // FL-07: la chiave resta nel worker; qui serve solo sapere CHE identità è.
      const { pubkey } = await unlockWithPasskeyFor(publicKey)
      if (pubkey !== publicKey) throw new Error(t('auth.restore.error.otherIdentity'))
      await restoreKeyFromWorker()
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.biometric.failed'))
    } finally {
      setUnlocking(false)
    }
  }

  const handleRestore = async () => {
    setError(null)
    try {
      let privkeyHex: string
      // Il pulsante si abilita su `input.trim()`: la decodifica deve usare lo
      // stesso testo, o uno spazio/a capo incollato da Note o da un password
      // manager fa fallire lo sblocco con un errore di formato incomprensibile.
      const chiave = input.trim()

      if (chiave.startsWith('nsec')) {
        const decoded = nip19.decode(chiave)
        if (decoded.type !== 'nsec') throw new Error(t('auth.restore.error.format'))
        const bytes = decoded.data as Uint8Array
        if (bytes.length !== 32) throw new Error(t('auth.restore.error.corrupt'))
        privkeyHex = bytesToHex(bytes)
      } else if (/^[0-9a-fA-F]{64}$/.test(chiave)) {
        privkeyHex = chiave.toLowerCase()
      } else {
        throw new Error(t('auth.restore.error.invalid'))
      }

      // Verifica che la chiave corrisponda alla pubkey salvata
      const derivedPubkey = derivePublicKey(privkeyHex)
      if (derivedPubkey !== publicKey) {
        throw new Error(t('auth.restore.error.mismatch'))
      }

      // Attesa: `restorePrivateKey` apre il Worker crypto e il DB dell'identità,
      // e può fallire. Senza `await` il rifiuto spariva e il pannello restava lì
      // a richiedere la stessa chiave, senza dire niente.
      await restorePrivateKey(privkeyHex)
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.restore.error.unknown'))
    }
  }

  return (
    <div className="fixed inset-0 ios-viewport-fixed desktop-below-titlebar z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-key-title"
        aria-describedby="restore-key-desc"
        tabIndex={-1}
        className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-white dark:bg-amoled-surface rounded-2xl shadow-2xl p-6 space-y-4 focus:outline-none border border-gray-200 dark:border-amoled-border"
      >
        <div className="flex items-start gap-3">
          <span className="text-primary dark:text-purple-300 shrink-0" aria-hidden="true"><Icon name="key" className="w-6 h-6" /></span>
          <div>
            <h2 id="restore-key-title" className="font-semibold text-gray-900 dark:text-gray-100">{t('auth.restore.title')}</h2>
            <p id="restore-key-desc" className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {t('auth.restore.body')}
            </p>
          </div>
        </div>

        {canBiometric && (
          <div className="space-y-2">
            <button
              ref={biometricBtnRef}
              onClick={handleBiometric}
              disabled={unlocking}
              className="w-full py-2.5 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light dark:from-purple-500 dark:to-purple-400 hover:brightness-110 disabled:opacity-50 text-white dark:text-amoled-bg rounded-xl text-sm font-medium transition flex items-center justify-center gap-2"
            >
              {unlocking ? (
                <>
                  <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  {t('auth.biometric.unlocking')}
                </>
              ) : (
                <><Icon name="fingerprint" className="w-4 h-4" /> {t('auth.restore.biometric')}</>
              )}
            </button>
            <div className="text-center text-xs text-gray-500 dark:text-gray-400">{t('auth.restore.orKey')}</div>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="restore-key-input" className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wide">
            {loginMethod === 'nsec' ? t('auth.restore.label.nsec') : t('auth.restore.label.nsecHex')}
          </label>
          <input
            id="restore-key-input"
            ref={inputRef}
            type="password"
            value={input}
            onChange={(e) => { setInput(e.target.value); setError(null) }}
            onKeyDown={(e) => e.key === 'Enter' && handleRestore()}
            placeholder={t('auth.restore.placeholder')}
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
          className="w-full py-2.5 touch:min-h-11 bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-medium transition-colors"
        >
          {t('auth.restore.submit')}
        </button>

        <button
          onClick={logout}
          className="w-full py-2 touch:min-h-11 text-gray-500 dark:text-gray-400 text-sm hover:text-red-500 transition-colors"
        >
          {t('auth.restore.logout')}
        </button>
      </div>
    </div>
  )
}
