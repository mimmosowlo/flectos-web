import { Icon } from '../ui/Icon'
import { useCallStore } from '../../store/callStore'
import { useSettingsStore } from '../../store/settingsStore'

// Pulsante chiamata nell'header della conversazione.
//
// Solo la voce: la videochiamata sta nel menu. Nell'header di un telefono, tre
// pulsanti da 44px accanto ad avatar e nome mangiano lo spazio del nome stesso,
// e il video è la scelta meno frequente delle due.
//
// Disabilitato quando le chiamate sono spente in Impostazioni o quando una
// chiamata è già in corso: avviarne una seconda chiuderebbe la prima.

export function CallButtons({ peerPubkey, blocked = false }: { peerPubkey: string; blocked?: boolean }) {
  const callsEnabled = useSettingsStore((s) => s.callsEnabled)
  const inCall = useCallStore((s) => s.session !== null)
  const startCall = useCallStore((s) => s.startCall)

  if (!callsEnabled) return null

  const disabled = inCall || blocked
  const title = blocked
    ? 'Contatto bloccato'
    : inCall
    ? 'Una chiamata è già in corso'
    : undefined

  // 44px: il minimo per un bersaglio di tocco su iOS e Android. Gli 8x8 di
  // Tailwind (32px) erano sotto, e questi due pulsanti stanno accanto ad altri.
  const cls = `shrink-0 w-11 h-11 rounded-lg flex items-center justify-center transition-colors ${
    disabled
      ? 'text-gray-300 dark:text-gray-700 cursor-not-allowed'
      : 'text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-primary dark:hover:text-purple-300'
  }`

  return (
    <>
      <button
        onClick={() => void startCall(peerPubkey, 'voice')}
        disabled={disabled}
        title={title ?? 'Chiamata vocale'}
        aria-label="Chiamata vocale"
        className={cls}
      >
        <Icon name="phone" className="w-[18px] h-[18px]" />
      </button>
    </>
  )
}
