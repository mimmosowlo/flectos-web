import { Modal } from './Modal'

interface ConfirmModalProps {
  title: string
  body: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmModal({
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  return (
    <Modal onClose={onCancel} title={title} maxWidth="max-w-sm">
      <div className="p-5 space-y-5">
        <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-line">
          {body}
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50 press-scale transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={
              danger
                ? 'px-4 py-2 touch:min-h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium disabled:opacity-50 press-scale transition-colors'
                : 'px-4 py-2 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 disabled:opacity-50 press-scale transition'
            }
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}
