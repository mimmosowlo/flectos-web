import { useState } from 'react'
import { nip19 } from 'nostr-tools'

interface Props {
  onClose: () => void
  onStart: (pubkey: string) => void
}

export function NewChatModal({ onClose, onStart }: Props) {
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  const handleSubmit = () => {
    const val = input.trim()
    if (!val) return

    try {
      let pubkey = val
      if (val.startsWith('npub1')) {
        const decoded = nip19.decode(val)
        if (decoded.type !== 'npub') throw new Error()
        pubkey = decoded.data as string
      }
      // Validazione minima: hex 64 char
      if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error()
      onStart(pubkey)
    } catch {
      setError('Inserisci un npub1… o una pubkey hex valida.')
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Nuova conversazione</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Incolla l'<strong>npub</strong> o la pubkey hex del destinatario.
        </p>
        <input
          type="text"
          placeholder="npub1… oppure hex"
          value={input}
          onChange={(e) => { setInput(e.target.value); setError('') }}
          onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
          autoFocus
          className="w-full px-4 py-3 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
          spellCheck={false}
          autoComplete="off"
        />
        {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
        <div className="flex gap-3 pt-1">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
          >
            Annulla
          </button>
          <button
            onClick={handleSubmit}
            className="flex-1 py-2.5 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-light transition-colors"
          >
            Inizia chat
          </button>
        </div>
      </div>
    </div>
  )
}
