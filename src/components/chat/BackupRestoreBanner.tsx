import { useEffect, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import { useAuthStore } from '../../store/authStore'
import { fetchBackupPointer, type BackupPointer } from '../../lib/backup/pointer'
import { doRestore, getBackupPromptHandled, markBackupPromptHandled } from '../../lib/backup/backupService'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'

/**
 * Banner discreto in cima alla lista chat quando l'utente accede su un dispositivo
 * nuovo (o dopo logout) ed esiste un backup cifrato su Blossom non ancora
 * ripristinato o ignorato su questo dispositivo.
 *
 * Non gira con signer esterni (NIP-07/NIP-46) per non provocare richieste di
 * firma/decifratura non richieste all'avvio (W-UX-2).
 */
export function BackupRestoreBanner() {
  const { t, locale } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  const [pointer, setPointer] = useState<BackupPointer | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!publicKey) return
    if (loginMethod !== 'generated' && loginMethod !== 'nsec') return
    let cancelled = false
    const timer = setTimeout(() => {
      void fetchBackupPointer(publicKey, loginMethod)
        .then((ptr) => {
          if (cancelled || !ptr) return
          if (getBackupPromptHandled(publicKey) === ptr.sha256.toLowerCase()) return
          setPointer(ptr)
        })
        .catch(() => {})
    }, 1500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [publicKey, loginMethod])

  if (!pointer || !publicKey) return null

  const dateLabel = formatDistanceToNow(pointer.createdAt * 1000, {
    addSuffix: true,
    locale: locale === 'it' ? dataIt : dataEn,
  })

  async function handleRestore() {
    if (!pointer || !publicKey || restoring) return
    setRestoring(true)
    setFailed(false)
    try {
      const res = await doRestore()
      if (res.restored) {
        markBackupPromptHandled(publicKey, pointer.sha256)
        window.location.reload()
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setRestoring(false)
    }
  }

  function handleDismiss() {
    if (!pointer || !publicKey) return
    markBackupPromptHandled(publicKey, pointer.sha256)
    setPointer(null)
  }

  return (
    <div className="mx-3 my-2 p-3 rounded-xl bg-[#f3eeff] dark:bg-purple-500/10 border border-purple-200/70 dark:border-purple-500/20 text-left">
      <div className="flex items-start gap-2.5">
        <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-white dark:bg-amoled-elevated text-primary dark:text-purple-300 mt-0.5">
          <Icon name="download" className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-gray-900 dark:text-gray-100">
            {t('chat.backupBanner.title')}
          </p>
          <p className="text-[11px] text-gray-600 dark:text-gray-300 mt-0.5">
            {t('chat.backupBanner.body', { when: dateLabel })}
          </p>
          {failed && (
            <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
              {t('settings.backup.restoreFailed')}
            </p>
          )}
          <div className="flex items-center gap-2 mt-2">
            <button
              type="button"
              disabled={restoring}
              onClick={() => void handleRestore()}
              className="px-3 py-1 rounded-lg text-xs font-medium bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110 disabled:opacity-60 transition"
            >
              {restoring ? t('settings.backup.restoring') : t('settings.backup.restore')}
            </button>
            <button
              type="button"
              disabled={restoring}
              onClick={handleDismiss}
              className="px-2.5 py-1 rounded-lg text-xs text-gray-600 dark:text-gray-400 hover:bg-white/60 dark:hover:bg-amoled-elevated transition"
            >
              {t('chat.backupBanner.dismiss')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
