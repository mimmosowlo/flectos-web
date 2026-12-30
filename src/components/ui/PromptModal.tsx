import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'

interface PromptModalProps {
  title: string
  initialValue?: string
  placeholder?: string
  confirmLabel: string
  cancelLabel: string
  onSubmit: (value: string) => void
  onClose: () => void
}

export function PromptModal({
  title,
  initialValue = '',
  placeholder,
  confirmLabel,
  cancelLabel,
  onSubmit,
  onClose,
}: PromptModalProps) {
  const [value, setValue] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const trimmed = value.trim()
  const handleConfirm = () => {
    if (!trimmed) return
    onSubmit(trimmed)
  }

  return (
    <Modal onClose={onClose} title={title} maxWidth="max-w-sm">
      <div className="p-5 space-y-4">
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && trimmed) {
              e.preventDefault()
              handleConfirm()
            }
          }}
          placeholder={placeholder}
          className="w-full px-3.5 py-2.5 rounded-xl border border-obsidian-line dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary"
        />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated press-scale transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!trimmed}
            onClick={handleConfirm}
            className="px-4 py-2 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed press-scale transition"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}
