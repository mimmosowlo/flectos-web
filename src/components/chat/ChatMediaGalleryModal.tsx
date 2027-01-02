import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { ImageLightbox } from './ImageLightbox'
import {
  decryptMediaToObjectUrl,
  formatAttachmentSize,
  getCachedDecryptedMediaUrl,
  isMediaDefinitelyGoneError,
  probeMediaExists,
  sanitizeAttachmentName,
  type MediaAvailability,
} from '../../lib/media/mediaCrypto'
import { resolveFallbackMediaUrls } from '../../lib/nostr/blossomFallback'
import { getMediaMessages } from '../../lib/db/database'
import { useAuthStore } from '../../store/authStore'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useHiddenMessagesStore } from '../../store/hiddenMessagesStore'
import type { DecryptedMessage } from '../../types/nostr'
import { useTranslation } from '../../i18n'

export type GalleryTab = 'photos' | 'audioVideo' | 'files'

export interface ClassifiedMedia {
  photos: DecryptedMessage[]
  audioVideo: DecryptedMessage[]
  files: DecryptedMessage[]
}

export interface ClassifyMediaOptions {
  nowSec?: number
  missingIds?: ReadonlySet<string>
  isExcluded?: (msg: DecryptedMessage) => boolean
}

function isValidHttpsMediaUrl(url: string | undefined): url is string {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed) return false
  try {
    return new URL(trimmed).protocol === 'https:'
  } catch {
    return false
  }
}

export function classifySharedMedia(
  messages: readonly DecryptedMessage[],
  options: ClassifyMediaOptions = {},
): ClassifiedMedia {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000)
  const { missingIds, isExcluded } = options
  const byId = new Map<string, DecryptedMessage>()
  for (const m of messages) {
    if (!isValidHttpsMediaUrl(m.mediaUrl)) continue
    if (m.sendState === 'failed') continue
    if (m.expiresAt != null && Number.isFinite(m.expiresAt) && m.expiresAt <= nowSec) continue
    if (missingIds?.has(m.id)) continue
    if (isExcluded?.(m)) continue
    byId.set(m.id, m)
  }
  const sorted = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt)
  const photos: DecryptedMessage[] = []
  const audioVideo: DecryptedMessage[] = []
  const files: DecryptedMessage[] = []
  for (const m of sorted) {
    if (m.mediaType === 'image') photos.push(m)
    else if (m.mediaType === 'audio' || m.mediaType === 'video') audioVideo.push(m)
    else files.push(m)
  }
  return { photos, audioVideo, files }
}

export async function findMissingMediaIds(
  messages: readonly DecryptedMessage[],
  probe: (url: string, signal?: AbortSignal) => Promise<MediaAvailability> = probeMediaExists,
  signal?: AbortSignal,
  concurrency = 6,
): Promise<Set<string>> {
  const byUrl = new Map<string, string[]>()
  for (const m of messages) {
    const url = m.mediaUrl?.trim()
    if (!url) continue
    const ids = byUrl.get(url)
    if (ids) ids.push(m.id)
    else byUrl.set(url, [m.id])
  }
  const entries = Array.from(byUrl.entries())
  const missing = new Set<string>()
  if (entries.length === 0) return missing

  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
    while (cursor < entries.length && !signal?.aborted) {
      const [url, ids] = entries[cursor++]
      const status = await probe(url, signal)
      if (status === 'missing') {
        for (const id of ids) missing.add(id)
      }
    }
  })
  await Promise.all(workers)
  return missing
}

/**
 * Filtra i candidati per la verifica HEAD automatica nella galleria: solo i media
 * inviati dall'utente (isOwn), evitando qualsiasi IP-leak zero-consent verso URL
 * scelti da terzi.
 */
export function selectAutoProbeCandidates(messages: readonly DecryptedMessage[]): DecryptedMessage[] {
  return messages.filter((m) => m.isOwn)
}

function formatDateTime(tsSec: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(tsSec * 1000))
  } catch {
    return ''
  }
}

function PhotoTile({
  message,
  onSelect,
  onUnavailable,
}: {
  message: DecryptedMessage
  onSelect: (msg: DecryptedMessage, url: string | null) => void
  onUnavailable: (messageId: string) => void
}) {
  const { t } = useTranslation()
  const isEncrypted = Boolean(message.mediaKey && message.mediaNonce)
  const initialCachedUrl =
    message.mediaUrl && isEncrypted
      ? getCachedDecryptedMediaUrl(
          message.mediaUrl,
          message.mediaKey!,
          message.mediaNonce!,
          message.mediaHash ?? '',
          message.mediaMime ?? '',
        )
      : null
  const [consented, setConsented] = useState(() => message.isOwn || Boolean(initialCachedUrl))
  const [url, setUrl] = useState<string | null>(initialCachedUrl)
  const [failed, setFailed] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    if (!consented) return
    let active = true
    const mUrl = message.mediaUrl
    if (!mUrl) return
    if (message.mediaKey && message.mediaNonce) {
      decryptMediaToObjectUrl(
        mUrl,
        message.mediaKey,
        message.mediaNonce,
        message.mediaHash ?? '',
        message.mediaMime ?? '',
        message.mediaHash ? () => resolveFallbackMediaUrls(mUrl, message.mediaHash!, message.senderPubkey) : undefined,
      )
        .then((objUrl) => { if (active) setUrl(objUrl) })
        .catch((err) => {
          if (!active) return
          if (isMediaDefinitelyGoneError(err)) {
            onUnavailable(message.id)
          } else {
            setFailed(true)
          }
        })
    } else {
      setUrl(mUrl)
    }
    return () => { active = false }
  }, [consented, retryCount, message, onUnavailable])

  const label = message.mediaName || t('chat.media.image')

  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        if (!consented) {
          setFailed(false)
          setConsented(true)
          return
        }
        if (failed) {
          setFailed(false)
          setRetryCount((n) => n + 1)
          return
        }
        if (!url) return
        onSelect(message, url)
      }}
      className="relative aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border flex items-center justify-center hover:opacity-90 transition-opacity"
    >
      {!consented ? (
        <span className="flex flex-col items-center justify-center gap-1 px-2 text-gray-500 dark:text-gray-400">
          <Icon name={isEncrypted ? 'lock' : 'image'} className="w-5 h-5" />
          <span className="text-[10px] leading-tight line-clamp-2">{t('chat.bubble.loadImage')}</span>
        </span>
      ) : url ? (
        <img
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          loading="lazy"
          onError={() => {
            if (!message.mediaKey && typeof navigator !== 'undefined' && navigator.onLine !== false) {
              onUnavailable(message.id)
            } else {
              setUrl(null)
              setFailed(true)
            }
          }}
        />
      ) : failed ? (
        <Icon name="image" className="w-6 h-6 text-gray-400" />
      ) : (
        <span className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      )}
    </button>
  )
}

interface Props {
  conversationId: string
  loadedMessages: readonly DecryptedMessage[]
  onClose: () => void
  onJumpToMessage: (messageId: string) => void
}

export function ChatMediaGalleryModal({
  conversationId,
  loadedMessages,
  onClose,
  onJumpToMessage,
}: Props) {
  const { t, locale } = useTranslation()
  const ownerPubkey = useAuthStore((s) => s.publicKey)
  const deletedMap = useDeletedMessagesStore((s) => s.deleted)
  const hiddenMap = useHiddenMessagesStore((s) => s.hidden)
  const [tab, setTab] = useState<GalleryTab>('photos')
  const [allMedia, setAllMedia] = useState<DecryptedMessage[]>(() => [...loadedMessages])
  const [missingIds, setMissingIds] = useState<Set<string>>(() => new Set())
  const [verifying, setVerifying] = useState(true)
  const [preview, setPreview] = useState<{ msg: DecryptedMessage; url: string } | null>(null)

  const markUnavailable = useCallback((id: string) => {
    setMissingIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  const isExcluded = useCallback((m: DecryptedMessage): boolean => {
    if (!ownerPubkey) return false
    const delState = useDeletedMessagesStore.getState()
    if (m.rumorId && delState.isDeletedBy(ownerPubkey, m.rumorId, m.senderPubkey)) return true
    if (delState.isDeletedBy(ownerPubkey, m.id, m.senderPubkey)) return true
    if (useHiddenMessagesStore.getState().isHidden(ownerPubkey, m.id)) return true
    return false
    // deletedMap / hiddenMap trigger re-evaluation when tombstones change while open.
  }, [ownerPubkey, deletedMap, hiddenMap])

  useEffect(() => {
    let active = true
    const ac = new AbortController()
    setVerifying(true)
    ;(async () => {
      let merged: DecryptedMessage[] = [...loadedMessages]
      try {
        const rows = await getMediaMessages()
        if (!active) return
        const forConv = rows.filter((m) => m.conversationId === conversationId)
        merged = [...loadedMessages, ...forConv]
      } catch {
        /* fallback to loadedMessages */
      }
      if (!active) return
      setAllMedia(merged)

      // Esclude subito i media gia' eliminati/nascosti/scaduti prima di fare HEAD.
      // Verifica automatica HEAD limitata ai soli media propri (isOwn) per non
      // esporre IP/orario verso host di terzi senza consenso esplicito.
      const preFiltered = classifySharedMedia(merged, { isExcluded })
      const candidates = selectAutoProbeCandidates([
        ...preFiltered.photos,
        ...preFiltered.audioVideo,
        ...preFiltered.files,
      ])
      const gone = await findMissingMediaIds(candidates, probeMediaExists, ac.signal)
      if (!active) return
      if (gone.size > 0) {
        setMissingIds((prev) => {
          const next = new Set(prev)
          for (const id of gone) next.add(id)
          return next
        })
      }
      setVerifying(false)
    })()
    return () => {
      active = false
      ac.abort()
    }
  }, [conversationId, loadedMessages, isExcluded])

  // Escape closes the fullscreen photo preview first, without closing the gallery underneath.
  useEffect(() => {
    if (!preview) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setPreview(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [preview])

  const classified = useMemo(
    () => classifySharedMedia(allMedia, { missingIds, isExcluded }),
    [allMedia, missingIds, isExcluded],
  )

  const jump = (id: string) => {
    setPreview(null)
    onClose()
    onJumpToMessage(id)
  }

  return (
    <>
      <Modal title={t('chat.gallery.title')} onClose={onClose} maxWidth="max-w-lg">
        <div className="flex flex-col max-h-[75dvh]">
          <div className="flex border-b border-gray-100 dark:border-amoled-border px-2 pt-1 gap-1 shrink-0">
            {([
              ['photos', t('chat.gallery.photos'), classified.photos.length],
              ['audioVideo', t('chat.gallery.audioVideo'), classified.audioVideo.length],
              ['files', t('chat.gallery.files'), classified.files.length],
            ] as const).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex-1 min-w-0 px-1.5 py-2.5 touch:min-h-[44px] text-xs font-medium border-b-2 transition-colors whitespace-nowrap truncate ${
                  tab === key
                    ? 'border-primary dark:border-purple-400 text-primary dark:text-purple-300'
                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                {label}
                {!verifying && count > 0 && <span className="ml-1 opacity-75">({count})</span>}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 sm:p-4">
            {verifying ? (
              <div className="py-12 flex items-center justify-center">
                <span className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            ) : (
              <>
            {tab === 'photos' && (
              classified.photos.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                  {t('chat.gallery.emptyPhotos')}
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {classified.photos.map((msg) => (
                    <PhotoTile
                      key={msg.id}
                      message={msg}
                      onUnavailable={markUnavailable}
                      onSelect={(m, url) => {
                        if (url) setPreview({ msg: m, url })
                        else jump(m.id)
                      }}
                    />
                  ))}
                </div>
              )
            )}

            {tab === 'audioVideo' && (
              classified.audioVideo.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                  {t('chat.gallery.emptyAudioVideo')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {classified.audioVideo.map((msg) => (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => jump(msg.id)}
                      className="w-full flex items-center gap-3 p-3 touch:min-h-[56px] rounded-xl hover:bg-gray-50 dark:hover:bg-amoled-elevated border border-gray-100 dark:border-amoled-border text-left transition-colors"
                    >
                      <span className="w-9 h-9 rounded-lg bg-primary/10 dark:bg-purple-500/15 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                        <Icon name={msg.mediaType === 'audio' ? 'mic' : 'video'} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {t(msg.mediaType === 'audio' ? 'chat.media.audio' : 'chat.media.video')}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {formatDateTime(msg.createdAt, locale)}
                        </p>
                      </div>
                      <span className="text-xs text-primary dark:text-purple-300 font-medium shrink-0 whitespace-nowrap">
                        <span className="hidden sm:inline">{t('chat.gallery.jumpToMessage')}</span>
                        <span className="sm:hidden" aria-label={t('chat.gallery.jumpToMessage')}>→</span>
                      </span>
                    </button>
                  ))}
                </div>
              )
            )}

            {tab === 'files' && (
              classified.files.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                  {t('chat.gallery.emptyFiles')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {classified.files.map((msg) => (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => jump(msg.id)}
                      className="w-full flex items-center gap-3 p-3 touch:min-h-[56px] rounded-xl hover:bg-gray-50 dark:hover:bg-amoled-elevated border border-gray-100 dark:border-amoled-border text-left transition-colors"
                    >
                      <span className="w-9 h-9 rounded-lg bg-primary/10 dark:bg-purple-500/15 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                        <Icon name="clip" className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {msg.mediaName || msg.content.trim() || msg.mediaMime || t('chat.attachment')}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {msg.mediaSize != null ? `${formatAttachmentSize(msg.mediaSize)} · ` : ''}
                          {formatDateTime(msg.createdAt, locale)}
                        </p>
                      </div>
                      <span className="text-xs text-primary dark:text-purple-300 font-medium shrink-0 whitespace-nowrap">
                        <span className="hidden sm:inline">{t('chat.gallery.jumpToMessage')}</span>
                        <span className="sm:hidden" aria-label={t('chat.gallery.jumpToMessage')}>→</span>
                      </span>
                    </button>
                  ))}
                </div>
              )
            )}
              </>
            )}
          </div>
        </div>
      </Modal>

      {preview && typeof document !== 'undefined' && createPortal(
        <ImageLightbox
          src={preview.url}
          alt={preview.msg.mediaName || t('chat.media.image')}
          label={t('chat.bubble.lightbox')}
          downloadName={sanitizeAttachmentName(preview.msg.mediaName ?? '', preview.msg.mediaMime)}
          zIndexClass="z-[70]"
          onClose={() => setPreview(null)}
          footer={
            <button
              type="button"
              onClick={() => jump(preview.msg.id)}
              className="px-4 py-2.5 touch:min-h-[44px] rounded-xl bg-primary text-white text-sm font-medium hover:brightness-110 transition shadow-lg"
            >
              {t('chat.gallery.jumpToMessage')}
            </button>
          }
        />,
        document.body,
      )}
    </>
  )
}
