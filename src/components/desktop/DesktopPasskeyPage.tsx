import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { copyText } from '../../lib/clipboard'
import { authorizeDesktopWithPasskey, isPasskeySupported } from '../../lib/auth/passkey'
import { computeSasCode, decodeDesktopPubRaw, isValidSessionId } from '../../lib/desktop/passkeyHandoff'
import { Icon } from '../ui/Icon'
import { ThemeToggle } from '../ui/ThemeToggle'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import brandIcon from '../../assets/brand-icon.webp'

export function DesktopPasskeyPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const sessionId = params.get('s') ?? ''
  const keyParam = params.get('k') ?? ''
  const desktopPubRaw = decodeDesktopPubRaw(keyParam)
  const validParams = isValidSessionId(sessionId) && desktopPubRaw !== null
  const supported = isPasskeySupported()

  const [sasCode, setSasCode] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useMessaggio()

  useEffect(() => {
    if (!validParams || !desktopPubRaw) return
    let active = true
    void computeSasCode(desktopPubRaw, sessionId)
      .then((code) => {
        if (active) setSasCode(code)
      })
      .catch(() => {})
    return () => { active = false }
  }, [validParams, keyParam, sessionId])

  const handleAuthorize = async () => {
    if (!desktopPubRaw || !validParams) return
    setBusy(true)
    setError(null)
    try {
      const res = await authorizeDesktopWithPasskey(desktopPubRaw, sessionId)
      setToken(res.token)
      if (await copyText(res.token)) {
        setCopied(true)
        setTimeout(() => setCopied(false), 3000)
      }
    } catch (e: unknown) {
      setError(daErrore(e, 'auth.biometric.failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = async () => {
    if (!token) return
    if (await copyText(token)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    }
  }

  return (
    <main className="hero-glow h-full overflow-y-auto relative">
      <div className="min-h-full flex items-center justify-center p-4">
      <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
        <LocaleSwitcher />
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border rounded-3xl shadow-xl dark:shadow-none p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-2">
          <img src={brandIcon} alt="" aria-hidden="true" className="w-14 h-14 mx-auto rounded-2xl ring-1 ring-purple-500/25" />
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {t('desktop.passkey.pageTitle')}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {t('desktop.passkey.pageBody')}
          </p>
        </div>

        {!validParams ? (
          <div role="alert" className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 p-4 text-sm text-red-700 dark:text-red-300">
            {t('desktop.passkey.invalidLink')}
          </div>
        ) : !supported ? (
          <div role="alert" className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 p-4 text-sm text-amber-800 dark:text-amber-300">
            {t('desktop.passkey.browserUnsupported')}
          </div>
        ) : token ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-green-50 dark:bg-green-950/25 border border-green-200 dark:border-green-900/40 p-4 flex items-start gap-2.5">
              <Icon name="check" className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-green-800 dark:text-green-300">
                  {t('desktop.passkey.authorizedTitle')}
                </p>
                <p className="text-xs text-green-700 dark:text-green-300">
                  {t('desktop.passkey.authorizedBody')}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-medium transition bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110"
            >
              <Icon name={copied ? 'check' : 'copy'} className="w-5 h-5" />
              {copied ? t('desktop.passkey.codeCopied') : t('desktop.passkey.copyCode')}
            </button>

            <code className="block w-full max-h-24 overflow-auto rounded-xl border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated px-3 py-2 text-xs break-all font-mono text-gray-700 dark:text-gray-200 select-all">
              {token}
            </code>

            <p className="text-xs text-center text-gray-600 dark:text-gray-300">
              {t('desktop.passkey.closeTabHint')}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-purple-200 dark:border-purple-800/60 bg-[#f3eeff] dark:bg-purple-500/10 p-4 text-center space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                {t('desktop.passkey.sasLabel')}
              </p>
              <p className="text-3xl font-bold font-mono tracking-widest text-primary dark:text-purple-300">
                {sasCode || '••• •••'}
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {t('desktop.passkey.sasHint')}
              </p>
            </div>

            <button
              type="button"
              disabled={busy || !sasCode}
              onClick={() => void handleAuthorize()}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-medium transition bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110 disabled:opacity-40"
            >
              <Icon name="fingerprint" className="w-5 h-5" />
              {busy ? t('auth.biometric.unlocking') : t('desktop.passkey.unlockButton')}
            </button>

            <p className="text-xs text-center text-gray-600 dark:text-gray-300">
              {t('desktop.passkey.privacyNote')}
            </p>

            {error && (
              <div role="alert" className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 p-3 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
          </div>
        )}
      </div>
      </div>
    </main>
  )
}
