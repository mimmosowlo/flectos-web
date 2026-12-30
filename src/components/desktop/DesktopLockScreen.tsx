import { useState, useRef, useEffect } from 'react'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { useDialogFocus } from '../ui/useDialogFocus'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { useAuthStore } from '../../store/authStore'

export function DesktopLockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [error, setError] = useMessaggio()
  const [shaking, setShaking] = useState(false)
  const shakeTimerRef = useRef<number | null>(null)
  const shakeRafRef = useRef<number | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useDialogFocus(dialogRef)

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      if (shakeTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(shakeTimerRef.current)
      }
      if (shakeRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(shakeRafRef.current)
      }
    }
  }, [])

  const triggerShake = () => {
    if (typeof window === 'undefined') return
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current)
    if (shakeRafRef.current !== null) window.cancelAnimationFrame(shakeRafRef.current)
    setShaking(false)
    shakeRafRef.current = window.requestAnimationFrame(() => {
      setShaking(true)
      shakeTimerRef.current = window.setTimeout(() => setShaking(false), 360)
    })
  }

  const handleUnlock = async () => {
    const bridge = getDesktopBridge()
    if (!bridge || !pin) return
    setBusy(true)
    setError(null)
    try {
      const res = await bridge.keychain.unlockWithPin(pin)
      if (res.ok) {
        setPin('')
        onUnlocked()
      } else if (res.retryAfterSec && res.retryAfterSec > 0) {
        setError({ chiave: 'desktop.lock.rateLimited', vars: { seconds: res.retryAfterSec } })
        triggerShake()
        inputRef.current?.focus()
      } else {
        setError({ chiave: 'desktop.lock.wrongPin' })
        triggerShake()
        inputRef.current?.focus()
      }
    } catch {
      setError({ chiave: 'desktop.lock.wrongPin' })
      triggerShake()
      inputRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async () => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    setBusy(true)
    setError(null)
    try {
      await bridge.keychain.resetVault().catch(() => {})
      await useAuthStore.getState().logout()
      setConfirmReset(false)
      onUnlocked()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="motion-backdrop-in fixed inset-0 desktop-below-titlebar z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="desktop-lock-title"
        aria-describedby="desktop-lock-desc"
        tabIndex={-1}
        className={`motion-modal-in w-full max-w-sm bg-white dark:bg-amoled-surface rounded-2xl p-6 space-y-5 border border-obsidian-line/70 dark:border-amoled-border shadow-modal-light dark:shadow-modal-dark focus:outline-none ${
          shaking ? 'motion-shake' : ''
        }`}
      >
        <div className="flex flex-col items-center text-center gap-2">
          <img
            src="/app/vault-lock-3d.webp"
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            className="w-16 h-16 object-contain"
          />
          <div>
            <h2 id="desktop-lock-title" className="font-semibold text-gray-900 dark:text-gray-100">
              {t('desktop.lock.title')}
            </h2>
            <p id="desktop-lock-desc" className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {t('desktop.lock.body')}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="desktop-lock-pin" className="sr-only">
            {t('desktop.lock.pinLabel')}
          </label>
          <input
            id="desktop-lock-pin"
            ref={inputRef}
            type="password"
            value={pin}
            disabled={busy}
            onChange={(e) => { setPin(e.target.value); setError(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && pin && !busy) void handleUnlock() }}
            placeholder={t('desktop.lock.pinPlaceholder')}
            autoComplete="off"
            aria-invalid={!!error}
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
          {error && (
            <p role="alert" className="text-xs text-red-500 dark:text-red-400">
              {error}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleUnlock()}
          disabled={!pin || busy}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 bg-gradient-to-br from-primary to-primary-light dark:from-purple-500 dark:to-purple-400 hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed press-scale shadow-violet-sm text-white dark:text-amoled-bg rounded-xl text-sm font-medium transition"
        >
          {busy && (
            <span className="inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
          )}
          {t('desktop.lock.unlock')}
        </button>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="w-full py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            {t('desktop.lock.forgotPin')}
          </button>
        ) : (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-3 space-y-2.5">
            <p className="text-xs text-red-700 dark:text-red-300">
              {t('desktop.lock.resetConfirmBody')}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReset()}
                className="flex-1 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {t('desktop.lock.resetConfirm')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmReset(false)}
                className="flex-1 py-1.5 rounded-lg border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 text-xs hover:bg-gray-100 dark:hover:bg-amoled-elevated"
              >
                {t('desktop.common.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
