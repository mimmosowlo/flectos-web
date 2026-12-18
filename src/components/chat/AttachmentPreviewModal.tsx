import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../ui/Icon'
import { shouldCompressImage } from '../../lib/media/compressImage'
import { useTranslation } from '../../i18n'

interface Props {
  file: File
  defaultCompress: boolean
  onCancel: () => void
  onSend: (compress: boolean) => void
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function AttachmentPreviewModal({ file, defaultCompress, onCancel, onSend }: Props) {
  const { t } = useTranslation()
  const isImage = file.type.startsWith('image/')
  const canCompress = shouldCompressImage(file.type, true)
  const [compress, setCompress] = useState(defaultCompress)

  const previewUrl = useMemo(() => (isImage ? URL.createObjectURL(file) : null), [file, isImage])
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const active = document.activeElement
        if (active instanceof HTMLButtonElement && active.dataset.previewAction === 'cancel') return
        if (active instanceof HTMLButtonElement && active.getAttribute('role') === 'switch') return
        e.preventDefault()
        onSend(canCompress ? compress : false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel, onSend, canCompress, compress])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label={t('chat.attachPreview.title')}
    >
      <div
        className="w-full max-w-md max-h-[90dvh] rounded-2xl bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-100 dark:border-amoled-border shrink-0">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate pr-2">
            {t('chat.attachPreview.title')}
          </h3>
          <button
            type="button"
            data-preview-action="cancel"
            onClick={onCancel}
            className="w-8 h-8 touch:w-11 touch:h-11 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
            aria-label={t('chat.attachPreview.cancel')}
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3 overflow-y-auto min-h-0">
          {isImage && previewUrl ? (
            <div className="w-full flex items-center justify-center bg-gray-100 dark:bg-amoled-elevated rounded-xl overflow-hidden max-h-[42dvh]">
              <img
                src={previewUrl}
                alt={file.name}
                className="max-h-[42dvh] max-w-full object-contain"
              />
            </div>
          ) : (
            <div className="flex items-center gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Icon name="clip" className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                  {file.name}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {formatFileSize(file.size)}
                </p>
              </div>
            </div>
          )}

          {isImage && (
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 px-0.5">
              <span className="truncate pr-2">{file.name}</span>
              <span className="shrink-0 font-mono">{formatFileSize(file.size)}</span>
            </div>
          )}

          {canCompress && (
            <div
              onClick={() => setCompress((v) => !v)}
              className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border px-3.5 py-2.5 touch:min-h-[52px] cursor-pointer select-none"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {t('chat.attachPreview.compress')}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {compress ? t('chat.attachPreview.compressOn') : t('chat.attachPreview.compressOff')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={compress}
                aria-label={t('chat.attachPreview.compress')}
                onClick={(e) => {
                  e.stopPropagation()
                  setCompress((v) => !v)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  compress ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    compress ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-gray-100 dark:border-amoled-border shrink-0">
          <button
            type="button"
            data-preview-action="cancel"
            onClick={onCancel}
            className="px-4 py-2 touch:min-h-[44px] rounded-xl text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
          >
            {t('chat.attachPreview.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onSend(canCompress ? compress : false)}
            className="px-4 py-2 touch:min-h-[44px] rounded-xl text-sm font-semibold bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg hover:brightness-110 transition flex items-center gap-1.5"
          >
            <Icon name="send" className="w-4 h-4" />
            {t('chat.attachPreview.send')}
          </button>
        </div>
      </div>
    </div>
  )
}
