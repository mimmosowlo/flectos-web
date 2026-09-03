import { Icon } from '../ui/Icon'
import { useCallStore } from '../../store/callStore'
import { useSettingsStore } from '../../store/settingsStore'

// Pulsanti chiamata nell'header della conversazione.
//
// Disabilitati quando le chiamate sono spente in Impostazioni o quando una
// chiamata è già in corso: avviarne una seconda chiuderebbe la prima.

export function CallButtons({ peerPubkey, blocked = false }: { peerPubkey: string; blocked?: boolean }) {
  const callsEnabled = useSettingsStore((s) => s.callsEnabled)
  const videoEnabled = useSettingsStore((s) => s.videoCallsEnabled)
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
      {videoEnabled && (
      <button
        onClick={() => void startCall(peerPubkey, 'video')}
        disabled={disabled}
        title={title ?? 'Videochiamata'}
        aria-label="Videochiamata"
        className={cls}
      >
        <Icon name="video" className="w-[18px] h-[18px]" />
      </button>
      )}
    </>
  )
}
