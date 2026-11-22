import { useTranslation } from '../../i18n'
import type { HistoryPage } from '../../lib/db/messageHistory'

/** Solo gli avvisi della cronologia: il caricamento e' continuo, allo scorrimento. */
export function HistoryNotice({page,error,onRetry}: {page: HistoryPage; error: boolean; onRetry:()=>void}) {
  const {t}=useTranslation()
  if (!error && !page.targetMissing) return null
  return <div className="flex flex-wrap items-center justify-center gap-1 shrink-0 border-b border-gray-100 dark:border-amoled-border" role="status">
    {page.targetMissing && <span className="text-xs px-2 py-2 text-gray-600 dark:text-gray-300">{t('chat.history.missing')}</span>}
    {error && <button className="px-3 py-2 touch:min-h-11 rounded-lg text-xs text-purple-600 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20" onClick={onRetry}>{t('chat.history.retry')}</button>}
  </div>
}
