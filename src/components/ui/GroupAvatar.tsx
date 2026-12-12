import { useState } from 'react'
import { useSettingsStore } from '../../store/settingsStore'

// Avatar di un gruppo: foto remota o iniziale.
//
// Esiste come componente unico perché il gate privacy era ripetuto a mano in
// cinque posti e in uno (SearchPanel) mancava: `group.picture` è un URL scelto
// dall'admin del gruppo, quindi caricarlo gli dice il tuo IP, che sei online e
// quando apri quella schermata, proprio ciò che `showExternalAvatars` (default
// OFF) serve a negare. Con la condizione scritta una sola volta, un sesto punto
// di rendering non può dimenticarla.
//
// `referrerPolicy="no-referrer"` è l'altra metà: senza, l'host della foto
// riceve anche l'URL da cui la stai guardando.

const SIZES = {
  sm: { box: 'w-7 h-7', text: 'text-xs' },
  md: { box: 'w-9 h-9', text: 'text-sm' },
  lg: { box: 'w-10 h-10', text: 'text-sm' },
  xl: { box: 'w-16 h-16', text: 'text-2xl' },
} as const

export type GroupAvatarSize = keyof typeof SIZES

export function GroupAvatar({
  name,
  picture,
  size = 'lg',
  shrink = true,
}: {
  name: string
  picture?: string
  size?: GroupAvatarSize
  /** `shrink-0` in un flex row. Off dove l'avatar è centrato da solo. */
  shrink?: boolean
}) {
  const showExternalAvatars = useSettingsStore((s) => s.showExternalAvatars)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const { box, text } = SIZES[size]
  const shrinkCls = shrink ? ' shrink-0' : ''

  if (picture && showExternalAvatars && failedSrc !== picture) {
    return (
      <img
        src={picture}
        alt={name}
        onError={() => setFailedSrc(picture)}
        referrerPolicy="no-referrer"
        className={`${box} rounded-full object-cover${shrinkCls}`}
      />
    )
  }
  return (
    <div className={`${box} rounded-full bg-purple-600 flex items-center justify-center${shrinkCls}`}>
      <span className={`text-white ${text} font-bold`}>{(name || '?').charAt(0).toUpperCase()}</span>
    </div>
  )
}
