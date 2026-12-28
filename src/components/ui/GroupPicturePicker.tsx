import { useRef, useState } from 'react'
import { Icon } from './Icon'
import { uploadFileAny } from '../../lib/nostr/nip96'
import { prepareImageForUpload } from '../../lib/media/compressImage'
import { useSettingsStore } from '../../store/settingsStore'
import { useTranslation } from '../../i18n'
import type { LoginMethod } from '../../lib/nostr/nip17Group'
import { GroupAvatar } from './GroupAvatar'

interface Props {
  picture?: string
  name: string
  loginMethod: LoginMethod
  onChange: (url: string | undefined) => void
}

// Selettore foto gruppo: cerchio cliccabile che carica un'immagine via NIP-96
// (stesso server degli allegati) e restituisce l'URL. Riusato in creazione
// (NewGroupModal) e in modifica (GroupInfoPanel).
export function GroupPicturePicker({ picture, name, loginMethod, onChange }: Props) {
  const { t } = useTranslation()
  const { uploadServer } = useSettingsStore()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [failed, setFailed] = useState(false)

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      setFailed(true)
      return
    }
    setUploading(true)
    setFailed(false)
    try {
      const sanitized = await prepareImageForUpload(file, { compress: true, stripMetadata: true })
      const url = await uploadFileAny(sanitized, uploadServer, loginMethod)
      onChange(url)
    } catch {
      setFailed(true)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="relative w-16 h-16 rounded-full overflow-hidden bg-purple-600 flex items-center justify-center hover:opacity-90 transition-opacity disabled:opacity-50"
        title={t('ui.groupPicture.change')}
      >
        {/* FL-32 (audit 2026-09-21): la foto si rende con `GroupAvatar`, l'unico
            componente che applica il gate `showExternalAvatars` E
            `referrerPolicy="no-referrer"`. Qui c'era un'immagine nuda con `src` da
            `picture`:
            l'URL è scelto dall'admin del gruppo, quindi caricarlo gli diceva il tuo
            IP, che sei online e quando hai aperto questa schermata — esattamente ciò
            che l'opzione (default OFF) serve a negare. Con il rendering in un posto
            solo, il settimo punto di rendering non può dimenticarsene. */}
        <GroupAvatar name={name} picture={picture} size="xl" shrink={false} />
        <span className="absolute bottom-0 inset-x-0 bg-black/40 text-white py-0.5 flex items-center justify-center">
          {uploading ? '…' : <Icon name="camera" className="w-3.5 h-3.5" />}
        </span>
      </button>
      {picture && !uploading && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="text-[10px] text-gray-500 dark:text-gray-400 hover:text-red-500 transition-colors"
        >
          {t('ui.groupPicture.remove')}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => { handleFile(e.target.files?.[0]); e.target.value = '' }}
      />
      {failed && <p className="text-[10px] text-red-500">{t('ui.groupPicture.uploadFailed')}</p>}
    </div>
  )
}
