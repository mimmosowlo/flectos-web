import { useTranslation } from '../../i18n'
import type { HistoryPage } from '../../lib/db/messageHistory'

export function HistoryPager({page,loading,error,onNavigate,onRetry}: {
  page: HistoryPage; loading: boolean; error: boolean
  onNavigate:(direction:'older'|'newer'|'latest')=>void; onRetry:()=>void
}) {
  const {t}=useTranslation()
  const button='px-3 py-2 rounded-lg text-xs text-purple-600 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 disabled:opacity-40'
  return <div className="flex flex-wrap items-center justify-center gap-1 shrink-0 border-b border-gray-100 dark:border-amoled-border" aria-busy={loading}>
    <button className={button} disabled={loading || !page.hasOlder} onClick={()=>onNavigate('older')}>{t('chat.history.older')}</button>
    <button className={button} disabled={loading || !page.hasNewer} onClick={()=>onNavigate('newer')}>{t('chat.history.newer')}</button>
    {(page.hasNewer || page.targetMissing) && <button className={button} disabled={loading} onClick={()=>onNavigate('latest')}>{t('chat.scroll.latest')}</button>}
    {page.targetMissing && <span className="text-xs px-2">{t('chat.history.missing')}</span>}
    {error && <button className={button} onClick={onRetry}>{t('chat.history.retry')}</button>}
  </div>
}
