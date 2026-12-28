import { useEffect, useRef, useState } from 'react'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { useSettingsStore } from '../../store/settingsStore'
import { uploadFileAny } from '../../lib/nostr/nip96'
import { prepareImageForUpload } from '../../lib/media/compressImage'
import { getProfileMeta, publishProfile, type ProfileEditField } from '../../lib/nostr/profilePublish'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

type Fields = Record<ProfileEditField, string>

const EMPTY: Fields = {
  display_name: '', name: '', about: '', picture: '', banner: '', nip05: '', lud16: '', website: '',
}

interface Props {
  onClose: () => void
}

/**
 * Editor del profilo Nostr (kind:0), come qualsiasi client Nostr. Pre-compila i
 * campi dall'ultimo kind:0 sui relay (merge-preserve al salvataggio), consente
 * upload di avatar/banner (NIP-96, immagini pubbliche) e pubblica l'aggiornamento.
 */
export function ProfileEditor({ onClose }: Props) {
  const { t } = useTranslation()
  const { publicKey, loginMethod } = useAuthStore()
  const setProfile = useProfileStore((s) => s.setProfile)
  const cached = useProfileStore((s) => (publicKey ? s.profiles[publicKey] : null))
  const { uploadServer, showExternalAvatars } = useSettingsStore()

  const [fields, setFields] = useState<Fields>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState<'picture' | 'banner' | null>(null)
  const [error, setError] = useMessaggio()

  const pictureInputRef = useRef<HTMLInputElement>(null)
  const bannerInputRef = useRef<HTMLInputElement>(null)
  const dirtyFieldsRef = useRef<Set<ProfileEditField>>(new Set())

  // Pre-compilazione: subito dalla cache (istantaneo), poi rifinita con l'ultimo
  // kind:0 dai relay (contiene anche banner/lud16/website non in cache).
  useEffect(() => {
    if (!publicKey) return
    dirtyFieldsRef.current.clear()
    setFields({
      ...EMPTY,
      display_name: cached?.display_name ?? '',
      name: cached?.name ?? '',
      about: cached?.about ?? '',
      picture: cached?.picture ?? '',
      nip05: cached?.nip05 ?? '',
    })
    let cancelled = false
    getProfileMeta(publicKey)
      .then((meta) => {
        if (cancelled || !meta) return
        setFields((prev) => {
          const dirty = dirtyFieldsRef.current
          return {
            display_name: dirty.has('display_name') ? prev.display_name : (meta.display_name ?? ''),
            name: dirty.has('name') ? prev.name : (meta.name ?? ''),
            about: dirty.has('about') ? prev.about : (meta.about ?? ''),
            picture: dirty.has('picture') ? prev.picture : (meta.picture ?? ''),
            banner: dirty.has('banner') ? prev.banner : (meta.banner ?? ''),
            nip05: dirty.has('nip05') ? prev.nip05 : (meta.nip05 ?? ''),
            lud16: dirty.has('lud16') ? prev.lud16 : (meta.lud16 ?? ''),
            website: dirty.has('website') ? prev.website : (meta.website ?? ''),
          }
        })
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [publicKey]) // eslint-disable-line

  const set = (key: ProfileEditField, value: string) => {
    dirtyFieldsRef.current.add(key)
    setFields((f) => ({ ...f, [key]: value }))
  }

  const handleUpload = async (file: File, field: 'picture' | 'banner') => {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      setError({ chiave: 'auth.profile.uploadFailed' })
      return
    }
    setUploading(field); setError(null)
    try {
      const sanitized = await prepareImageForUpload(file, { compress: true, stripMetadata: true })
      const url = await uploadFileAny(sanitized, uploadServer, loginMethod ?? 'generated')
      set(field, url)
    } catch {
      setError({ chiave: 'auth.profile.uploadFailed' })
    } finally {
      setUploading(null)
    }
  }

  const handleSave = async () => {
    if (!publicKey || saving) return
    setSaving(true); setError(null)
    try {
      const meta = await publishProfile({
        pubkey: publicKey,
        fields,
        loginMethod: loginMethod ?? 'generated',
      })
      // Riflette subito nella UI (nome/avatar) senza aspettare il re-fetch.
      setProfile({
        pubkey: publicKey,
        name: meta.name,
        display_name: meta.display_name,
        picture: meta.picture,
        about: meta.about,
        nip05: meta.nip05,
        nip05Verified: undefined, // il nome NIP-05 andrà riverificato
        fetchedAt: Math.floor(Date.now() / 1000),
      })
      onClose()
    } catch (e) {
      setError(daErrore(e, 'auth.profile.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const inputClass =
    'w-full rounded-xl border border-gray-200 dark:border-amoled-border px-3 py-2 text-sm ' +
    'bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 ' +
    'placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary'

  const field = (label: string, key: ProfileEditField, placeholder = '', type = 'text') => {
    const id = `profile-field-${key}`
    return (
      <div className="space-y-1">
        <label htmlFor={id} className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</label>
        <input id={id} type={type} className={inputClass} value={fields[key]}
          placeholder={placeholder} onChange={(e) => set(key, e.target.value)} />
      </div>
    )
  }

  return (
    <Modal
      onClose={onClose}
      title={t('auth.profile.title')}
      maxWidth="max-w-md"
      footer={
        <div className="space-y-2">
          {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 py-2 touch:min-h-11 text-sm rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
            >
              {t('auth.profile.cancel')}
            </button>
            <button
              onClick={handleSave}
              disabled={saving || loading || uploading !== null}
              className="flex-1 py-2 touch:min-h-11 text-sm rounded-xl bg-purple-700 hover:bg-purple-600 active:bg-purple-800 text-white font-medium transition-colors disabled:opacity-50"
            >
              {saving ? t('auth.profile.saving') : t('auth.profile.save')}
            </button>
          </div>
        </div>
      }
    >
      <div className="p-5 space-y-4">
        {/* Banner + avatar */}
        <div className="relative">
          <button
            type="button"
            className="relative block h-24 w-full rounded-xl bg-gray-100 dark:bg-amoled-elevated cursor-pointer overflow-hidden focus:outline-none focus:ring-2 focus:ring-primary"
            onClick={() => bannerInputRef.current?.click()}
            title={t('auth.profile.banner')}
            aria-label={t('auth.profile.banner')}
          >
            {showExternalAvatars && /^https:\/\//i.test(fields.banner) && (
              <img
                src={fields.banner}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            )}
            {uploading === 'banner' && (
              <span className="absolute inset-0 bg-black/30 flex items-center justify-center text-xs text-white">{t('auth.profile.loading')}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => pictureInputRef.current?.click()}
            className="absolute -bottom-6 left-4 w-16 h-16 rounded-full border-4 border-white dark:border-amoled-surface bg-gray-200 dark:bg-amoled-elevated overflow-hidden flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-primary"
            title={t('auth.profile.avatar')}
            aria-label={t('auth.profile.avatar')}
          >
            {showExternalAvatars && /^https:\/\//i.test(fields.picture) ? (
              <img
                src={fields.picture}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : uploading === 'picture' ? (
              <span className="text-[10px] text-gray-500 dark:text-gray-400">…</span>
            ) : (
              <span className="text-gray-400 dark:text-gray-500"><Icon name="camera" className="w-6 h-6" /></span>
            )}
            {uploading === 'picture' && showExternalAvatars && /^https:\/\//i.test(fields.picture) && (
              <span className="absolute inset-0 bg-black/30 flex items-center justify-center text-[10px] text-white">…</span>
            )}
          </button>
        </div>
        <input ref={pictureInputRef} type="file" accept="image/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f, 'picture'); e.target.value = '' }} />
        <input ref={bannerInputRef} type="file" accept="image/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f, 'banner'); e.target.value = '' }} />

        <div className="pt-6 space-y-3">
          {field(t('auth.profile.field.displayName'), 'display_name', t('auth.profile.field.displayName.ph'))}
          {field(t('auth.profile.field.username'), 'name', t('auth.profile.field.username.ph'))}
          <div className="space-y-1">
            <label htmlFor="profile-field-about" className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('auth.profile.field.bio')}</label>
            <textarea id="profile-field-about" className={inputClass + ' resize-none'} rows={3} value={fields.about}
              placeholder={t('auth.profile.field.bio.ph')} onChange={(e) => set('about', e.target.value)} />
          </div>
          {field(t('auth.profile.field.avatarUrl'), 'picture', t('auth.profile.placeholder.url'))}
          {field(t('auth.profile.field.bannerUrl'), 'banner', t('auth.profile.placeholder.url'))}
          {field(t('auth.profile.field.nip05'), 'nip05', t('auth.profile.placeholder.nip05'))}
          {field(t('auth.profile.field.lud16'), 'lud16', t('auth.profile.placeholder.lud16'))}
          {field(t('auth.profile.field.website'), 'website', t('auth.profile.placeholder.url'), 'url')}
        </div>
      </div>
    </Modal>
  )
}
