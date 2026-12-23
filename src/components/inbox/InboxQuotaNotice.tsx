import { useAuthStore } from '../../store/authStore'
import { useInboxStatusStore } from '../../store/inboxStatusStore'
import { useTranslation } from '../../i18n'

export function InboxQuotaNotice() {
  const pubkey = useAuthStore(state => state.publicKey)
  const full = useInboxStatusStore(state => state.full[pubkey] === true)
  const { t } = useTranslation()
  if (!full) return null
  return <div role="alert" className="px-4 py-3 text-xs bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
    {t('settings.inbox.storage.full')}
  </div>
}
