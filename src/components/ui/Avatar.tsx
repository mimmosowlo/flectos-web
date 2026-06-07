import { useState } from 'react'
import { nip19 } from 'nostr-tools'
import { useSettingsStore } from '../../store/settingsStore'

interface Props {
  pubkey: string
  picture?: string
  name?: string
  size?: 'sm' | 'md' | 'lg'
}

const SIZE_CLASSES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base'
}

export function Avatar({ pubkey, picture, name, size = 'md' }: Props) {
  const [imgError, setImgError] = useState(false)
  const showExternalAvatars = useSettingsStore((s) => s.showExternalAvatars)

  const initials = name
    ? name.slice(0, 2).toUpperCase()
    : nip19.npubEncode(pubkey).slice(4, 6).toUpperCase()

  const sizeClass = SIZE_CLASSES[size]

  if (picture && !imgError && showExternalAvatars) {
    return (
      <img
        src={picture}
        alt={name ?? pubkey.slice(0, 8)}
        onError={() => setImgError(true)}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-full object-cover shrink-0 bg-purple-100 dark:bg-purple-900`}
      />
    )
  }

  return (
    <div
      className={`${sizeClass} rounded-full bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-200 font-semibold flex items-center justify-center shrink-0`}
      title={name ?? pubkey}
    >
      {initials}
    </div>
  )
}
