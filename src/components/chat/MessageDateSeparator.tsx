import {format,isSameDay} from 'date-fns'
import {enUS,it} from 'date-fns/locale'
import {useTranslation} from '../../i18n'
import {hasMessageTime} from '../../lib/chat/messageOrder'

export function MessageDateSeparator({timestamp}:{timestamp:number}) {
  const {t,locale}=useTranslation()
  const date=new Date(timestamp*1000),today=new Date(),yesterday=new Date()
  yesterday.setDate(today.getDate()-1)
  const label=!hasMessageTime({createdAt:timestamp}) ? t('search.unknownDate')
    : isSameDay(date,today) ? t('chat.history.today')
    : isSameDay(date,yesterday) ? t('chat.history.yesterday')
    : format(date,'EEEE d MMMM yyyy',{locale:locale==='it'?it:enUS})
  return <div className="flex items-center gap-3 my-3"><div className="flex-1 h-px bg-gray-200 dark:bg-amoled-border"/><span className="text-xs font-medium text-gray-400 dark:text-gray-600 capitalize">{label}</span><div className="flex-1 h-px bg-gray-200 dark:bg-amoled-border"/></div>
}
