import { useState } from 'react'
import { Icon } from '../ui/Icon'
import { useRelayStore } from '../../store/relayStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'

export function RelayManager() {
  const { relays, addRelay, removeRelay, resetToDefaults } = useRelayStore()
  const statuses = useRelayStatusStore((s) => s.statuses)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  const handleAdd = () => {
    const url = input.trim()
    if (!url) return
    if (!url.startsWith('wss://')) {
      setError("L'URL deve iniziare con wss://")
      return
    }
    if (relays.includes(url)) {
      setError('Relay già presente')
      return
    }
    try {
      addRelay(url)
      setInput('')
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleAdd()
  }

  const statusDot = (url: string) => {
    const s = statuses[url]
    if (s === 'connected') return 'bg-green-500'
    if (s === 'error') return 'bg-red-500'
    return 'bg-yellow-400 animate-pulse'
  }

  return (
    <div className="space-y-4 w-full min-w-0">

      {/* ── Aggiungi relay ── */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Aggiungi relay
        </label>
        {/* flex-wrap evita che input+button escano dal bordo su viewport stretti */}
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => { setInput(e.target.value); setError('') }}
            onKeyDown={handleKeyDown}
            placeholder="wss://relay.example.com"
            className="flex-1 min-w-0 px-3 py-2 text-sm border border-gray-300 dark:border-amoled-border dark:bg-amoled-elevated dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
          />
          <button
            onClick={handleAdd}
            className="shrink-0 px-4 py-2 bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm rounded-lg hover:brightness-110 transition whitespace-nowrap"
          >
            Aggiungi
          </button>
        </div>
        {error && (
          <p className="mt-1 text-xs text-red-500">{error}</p>
        )}
      </div>

      {/* ── Lista relay attivi ── */}
      <div>
        <div className="flex items-center justify-between mb-2 gap-2">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300 shrink-0">
            Relay attivi ({relays.length})
          </span>
          {/* whitespace-nowrap + shrink-0 impedisce troncamento */}
          <button
            onClick={resetToDefaults}
            className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors shrink-0 whitespace-nowrap"
          >
            Ripristina default
          </button>
        </div>

        <ul className="space-y-2">
          {relays.map((url) => (
            <li
              key={url}
              className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-amoled-elevated rounded-lg text-sm min-w-0"
            >
              {/* min-w-0 + overflow-hidden + flex-1 consentono il truncate dell'URL */}
              <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(url)}`} />
                <span className="text-gray-700 dark:text-gray-200 truncate text-xs sm:text-sm">
                  {url}
                </span>
              </div>
              {/* shrink-0 garantisce che il pulsante ✕ sia sempre visibile */}
              <button
                onClick={() => removeRelay(url)}
                disabled={relays.length <= 1}
                title={relays.length <= 1 ? 'Devi avere almeno un relay' : 'Rimuovi'}
                aria-label="Rimuovi relay"
                className="shrink-0 text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
