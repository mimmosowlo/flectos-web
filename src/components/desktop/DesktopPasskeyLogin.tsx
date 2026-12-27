import { useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { useAuthStore } from '../../store/authStore'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

const BTN_PRIMARY =
  'w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-medium transition ' +
  'bg-gradient-to-br from-primary-light to-purple-500 text-white hover:brightness-110 ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg ' +
  'disabled:opacity-40 disabled:cursor-not-allowed'

export function DesktopPasskeyLogin() {
  const { t } = useTranslation()
  const setAuth = useAuthStore((s) => s.setAuth)
  const bridge = getDesktopBridge()

  const [session, setSession] = useState<{ sasCode: string; url: string } | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useMessaggio()

  if (!bridge) return null

  const handleStart = async () => {
    setError(null)
    setBusy(true)
    try {
      const res = await bridge.passkey.start()
      setSession({ sasCode: res.sasCode, url: res.url })
      setTokenInput('')
    } catch {
      setError({ chiave: 'desktop.passkey.startFailed' })
    } finally {
      setBusy(false)
    }
  }

  const handleComplete = async () => {
    setError(null)
    setBusy(true)
    try {
      let raw = tokenInput.trim()
      if (!raw && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        try {
          raw = (await navigator.clipboard.readText()).trim()
          if (raw) setTokenInput(raw)
        } catch {
          // Clipboard read may be unavailable; show hint below
        }
      }
      if (!raw) {
        setError({ chiave: 'desktop.passkey.pasteRequired' })
        return
      }
      const res = await bridge.passkey.complete(raw)
      if (!res.ok || !res.pubkey || !res.privkeyHex || !res.loginMethod) {
        setError({ chiave: res.error === 'expired' ? 'desktop.passkey.expired' : 'desktop.passkey.invalidToken' })
        return
      }
      setSession(null)
      setTokenInput('')
      await setAuth({
        publicKey: res.pubkey,
        privateKey: res.privkeyHex,
        loginMethod: res.loginMethod,
      })
    } catch {
      setError({ chiave: 'desktop.passkey.invalidToken' })
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    setError(null)
    setSession(null)
    setTokenInput('')
    await bridge.passkey.cancel().catch(() => {})
  }

  const handleCopyUrl = async () => {
    if (!session) return
    if (await copyText(session.url)) {
      setCopiedUrl(true)
      setTimeout(() => setCopiedUrl(false), 2000)
    }
  }

  return (
    <div className="mb-6 space-y-3">
      {!session ? (
        <button
          type="button"
          onClick={() => void handleStart()}
          disabled={busy}
          className={BTN_PRIMARY}
        >
          <Icon name="fingerprint" className="w-5 h-5" />
          {t('desktop.passkey.loginButton')}
        </button>
      ) : (
        <div className="rounded-2xl border border-purple-200 dark:border-purple-800/60 bg-[#f3eeff] dark:bg-purple-500/10 p-4 space-y-3">
          <div className="text-center space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
              {t('desktop.passkey.sasLabel')}
            </p>
            <p className="text-2xl font-bold font-mono tracking-widest text-primary dark:text-purple-300">
              {session.sasCode}
            </p>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              {t('desktop.passkey.desktopStep')}
            </p>
          </div>

          <input
            type="text"
            value={tokenInput}
            onChange={(e) => { setTokenInput(e.target.value); setError(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void handleComplete() }}
            placeholder={t('desktop.passkey.tokenPlaceholder')}
            aria-label={t('desktop.passkey.tokenPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            className="w-full px-3 py-2 rounded-xl border border-[#e6dcf7] dark:border-amoled-border bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/50"
          />

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleComplete()}
            className={BTN_PRIMARY}
          >
            <Icon name="check" className="w-4 h-4" />
            {t('desktop.passkey.pasteAndSignIn')}
          </button>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="flex-1 py-1.5 rounded-lg border border-gray-300 dark:border-amoled-border text-xs text-gray-700 dark:text-gray-200 hover:bg-white/70 dark:hover:bg-amoled-elevated transition-colors"
            >
              {copiedUrl ? t('desktop.passkey.linkCopied') : t('desktop.passkey.copyLink')}
            </button>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="flex-1 py-1.5 rounded-lg border border-gray-300 dark:border-amoled-border text-xs text-gray-700 dark:text-gray-200 hover:bg-white/70 dark:hover:bg-amoled-elevated transition-colors"
            >
              {t('desktop.common.cancel')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3 text-xs text-gray-600 dark:text-gray-300">
        <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
        {t('auth.biometric.orOther')}
        <span className="flex-1 h-px bg-[#ece4fb] dark:bg-amoled-border" />
      </div>
    </div>
  )
}
