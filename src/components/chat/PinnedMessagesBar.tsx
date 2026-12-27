import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { Modal } from '../ui/Modal'
import { parseGeoUri } from '../../lib/geo/geohash'
import type { DecryptedMessage } from '../../types/nostr'
import { useTranslation } from '../../i18n'

export interface ResolvedPinnedMessage {
  wireId: string
  message: DecryptedMessage
  senderLabel?: string
}

interface Props {
  messages: ResolvedPinnedMessage[]
  onJump: (wireId: string) => void
  onUnpin?: (wireId: string) => void
}

function pinPreviewText(msg: DecryptedMessage, t: ReturnType<typeof useTranslation>['t']): string {
  const trimmed = msg.content.trim()
  if (trimmed) {
    if (parseGeoUri(trimmed)) return t('chat.location.fallbackLabel')
    return trimmed
  }
  switch (msg.mediaType) {
    case 'image':
      return t('chat.media.image')
    case 'audio':
      return t('chat.media.audio')
    case 'video':
      return t('chat.media.video')
    case 'file':
      return msg.mediaName?.trim() || t('chat.attachment')
    default:
      return t('chat.attachment')
  }
}

export function PinnedMessagesBar({ messages, onJump, onUnpin }: Props) {
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(0)
  const [listOpen, setListOpen] = useState(false)

  useEffect(() => {
    if (messages.length === 0) {
      setActiveIndex(0)
      setListOpen(false)
    } else if (activeIndex >= messages.length) {
      setActiveIndex(0)
    }
  }, [messages.length, activeIndex])

  if (messages.length === 0) return null

  const safeIdx = activeIndex < messages.length ? activeIndex : 0
  const active = messages[safeIdx]
  const preview = pinPreviewText(active.message, t)
  const title =
    messages.length > 1
      ? t('chat.pin.bannerTitleCount', { current: safeIdx + 1, total: messages.length })
      : t('chat.pin.bannerTitle')

  const handleBarClick = () => {
    onJump(active.wireId)
    if (messages.length > 1) {
      setActiveIndex((prev) => (prev + 1) % messages.length)
    }
  }

  return (
    <>
      <div className="shrink-0 bg-white dark:bg-amoled-surface border-b border-gray-200 dark:border-amoled-border px-3 py-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={handleBarClick}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left rounded-lg px-1.5 py-1 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors touch:min-h-11"
        >
          <span className="w-0.5 self-stretch rounded-full bg-primary shrink-0" aria-hidden="true" />
          <Icon name="pushPin" className="w-4 h-4 text-primary dark:text-purple-300 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-primary dark:text-purple-300 leading-tight truncate">{title}</p>
            <p className="text-xs text-gray-600 dark:text-gray-300 truncate leading-snug">
              {active.senderLabel ? `${active.senderLabel}: ${preview}` : preview}
            </p>
          </div>
        </button>

        {messages.length > 1 && (
          <button
            type="button"
            onClick={() => setListOpen(true)}
            aria-label={t('chat.pin.showAll')}
            title={t('chat.pin.showAll')}
            className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors shrink-0"
          >
            <Icon name="dots" className="w-4 h-4" />
          </button>
        )}

        {onUnpin && (
          <button
            type="button"
            onClick={() => onUnpin(active.wireId)}
            aria-label={t('chat.pin.unpin')}
            title={t('chat.pin.unpin')}
            className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors shrink-0"
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        )}
      </div>

      {listOpen && (
        <Modal
          onClose={() => setListOpen(false)}
          title={t('chat.pin.modalTitle', { count: messages.length })}
        >
          <div className="divide-y divide-gray-100 dark:divide-amoled-border">
            {messages.map((item) => {
              const itemPreview = pinPreviewText(item.message, t)
              return (
                <div
                  key={item.wireId}
                  className="flex items-center gap-2 px-3 py-2 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setListOpen(false)
                      onJump(item.wireId)
                    }}
                    className="flex-1 min-w-0 flex items-start gap-2.5 text-left py-1 touch:min-h-11"
                  >
                    <Icon name="pushPin" className="w-4 h-4 text-primary dark:text-purple-300 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      {item.senderLabel && (
                        <p className="text-[11px] font-semibold text-primary dark:text-purple-300 truncate">
                          {item.senderLabel}
                        </p>
                      )}
                      <p className="text-sm text-gray-700 dark:text-gray-200 line-clamp-2 break-words">
                        {itemPreview}
                      </p>
                    </div>
                  </button>
                  {onUnpin && (
                    <button
                      type="button"
                      onClick={() => onUnpin(item.wireId)}
                      aria-label={t('chat.pin.unpin')}
                      title={t('chat.pin.unpin')}
                      className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors shrink-0"
                    >
                      <Icon name="close" className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </Modal>
      )}
    </>
  )
}
