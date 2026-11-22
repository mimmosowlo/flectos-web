import { useAuthStore } from '../../store/authStore'
import { useAtRestStore } from '../../store/atRestStore'
import { useTranslation } from '../../i18n'

export function AtRestQueueNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const publicKey = useAuthStore(state => state.publicKey)
  const { richiesta, inCoda, degradato, plaintextOptIn } = useAtRestStore()
  const { t } = useTranslation()
  if (!publicKey || !richiesta || plaintextOptIn || (!degradato && inCoda === 0)) return null
  return (
    <div role="status" className="shrink-0 px-4 py-3 text-xs bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <p className="font-medium">{t('settings.privacy.atRestDegraded.title')}</p>
      <p className="mt-1">{t('settings.privacy.atRestDegraded.queued', { count: inCoda })}</p>
      <p className="mt-1">{t('settings.privacy.atRestDegraded.body')}</p>
      <button type="button" onClick={onOpenSettings} className="mt-2 underline underline-offset-2 font-medium">
        {t('settings.title')}
      </button>
    </div>
  )
}
