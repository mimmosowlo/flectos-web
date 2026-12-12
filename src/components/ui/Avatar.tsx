import { useState } from 'react'
import { nip19 } from 'nostr-tools'
import { useSettingsStore } from '../../store/settingsStore'
import { useTranslation } from '../../i18n'

interface Props {
  pubkey: string
  picture?: string
  name?: string
  size?: 'sm' | 'md' | 'lg'
  /** Se presente, l'avatar diventa cliccabile (es. apre il profilo Nostr). */
  onClick?: () => void
}

const SIZE_CLASSES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base'
}

export function Avatar({ pubkey, picture, name, size = 'md', onClick }: Props) {
  const { t } = useTranslation()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showExternalAvatars = useSettingsStore((s) => s.showExternalAvatars)

  const initials = name
    ? name.slice(0, 2).toUpperCase()
    : nip19.npubEncode(pubkey).slice(4, 6).toUpperCase()

  const sizeClass = SIZE_CLASSES[size]
  // Wrapper: <button> se cliccabile (accessibile), altrimenti niente wrapper.
  const clickable = Boolean(onClick)
  const clickClass = clickable ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''

  const inner = (picture && failedSrc !== picture && showExternalAvatars) ? (
    <img
      src={picture}
      alt={name ?? pubkey.slice(0, 8)}
      onError={() => setFailedSrc(picture)}
      referrerPolicy="no-referrer"
      className={`${sizeClass} rounded-full object-cover shrink-0 bg-purple-100 dark:bg-purple-900 ${clickClass}`}
    />
  ) : (
    <div
      className={`${sizeClass} rounded-full bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-200 font-semibold flex items-center justify-center shrink-0 ${clickClass}`}
      title={name ?? pubkey}
    >
      {initials}
    </div>
  )

  if (!clickable) return inner
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('ui.avatar.openProfile', { name: name ?? pubkey.slice(0, 8) })}
      className="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-primary"
    >
      {inner}
    </button>
  )
}
