import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { ConfirmModal } from '../ui/ConfirmModal'
import { useRelayStore } from '../../store/relayStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { getEntitlementStatus, fetchCatalog } from '../../lib/nostr/entitlementClient'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

function hostOf(url: string): string {
  try { return new URL(url).host } catch { return url }
}

export function RelayManager() {
  const { t } = useTranslation()
  const { relays, addRelay, removeRelay, resetToDefaults } = useRelayStore()
  const statuses = useRelayStatusStore((s) => s.statuses)
  // Relay gestiti da servizi (es. l'inbox relay quando attivo): mostrati in lista
  // ma NON nel pool generale (usano NIP-42, hanno un reader dedicato).
  const managed = useSettingsStore((s) => s.dmRelayExtras)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  const [retentionDays, setRetentionDays] = useState<number | null>(null)
  const [input, setInput] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)
  const [error, setError] = useMessaggio()

  // Giorni di retention del tier inbox dell'utente (dal catalogo → coerente col server).
  useEffect(() => {
    if (managed.length === 0) return
    let alive = true
    Promise.all([
      getEntitlementStatus({ service: 'inbox', loginMethod }),
      fetchCatalog('inbox'),
    ])
      .then(([status, catalog]) => {
        const sec = catalog.tiers.find((t) => t.id === status.tier)?.quota?.retentionSec
        if (alive && sec) setRetentionDays(Math.round(sec / 86400))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [managed.length, loginMethod])

  const handleAdd = () => {
    const url = input.trim()
    if (!url) return
    if (!url.startsWith('wss://')) {
      setError({ chiave: 'settings.relays.error.scheme' })
      return
    }
    if (relays.includes(url)) {
      setError({ chiave: 'settings.relays.error.duplicate' })
      return
    }
    try {
      addRelay(url)
      setInput('')
      setError(null)
    } catch (e) {
      setError({ testo: (e as Error).message })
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
          {t('settings.relays.add')}
        </label>
        {/* flex-wrap evita che input+button escano dal bordo su viewport stretti */}
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => { setInput(e.target.value); setError(null) }}
            onKeyDown={handleKeyDown}
            placeholder="wss://relay.example.com"
            className="flex-1 min-w-0 px-3 py-2 text-sm border border-gray-300 dark:border-amoled-border dark:bg-amoled-elevated dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
          />
          <button
            onClick={handleAdd}
            className="shrink-0 px-4 py-2 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm rounded-lg hover:brightness-110 transition whitespace-nowrap"
          >
            {t('settings.relays.addButton')}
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
            {t('settings.relays.active', { count: relays.length + managed.length })}
          </span>
          {/* whitespace-nowrap + shrink-0 impedisce troncamento */}
          <button
            onClick={() => setConfirmReset(true)}
            className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors shrink-0 whitespace-nowrap"
          >
            {t('settings.relays.reset')}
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
                <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(url)}`} aria-hidden="true" />
                <span className="sr-only">{statuses[url] === 'connected' ? t('ui.relay.connected') : statuses[url] === 'connecting' ? t('ui.relay.connecting') : t('ui.relay.error')}</span>
                <span className="text-gray-700 dark:text-gray-200 truncate text-xs sm:text-sm">
                  {url}
                </span>
              </div>
              {/* shrink-0 garantisce che il pulsante ✕ sia sempre visibile */}
              <button
                onClick={() => removeRelay(url)}
                disabled={relays.length <= 1}
                title={relays.length <= 1 ? t('settings.relays.cannotRemove') : t('settings.relays.remove')}
                aria-label={t('settings.relays.removeAria')}
                className="shrink-0 text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </li>
          ))}

          {/* Relay gestiti (inbox Flectos): voce read-only con badge, non rimovibile
              da qui (si disattiva dalla sezione Inbox relay). */}
          {managed.map((url) => (
            <li
              key={url}
              className="flex items-center gap-2 px-3 py-2 bg-primary/5 dark:bg-purple-500/10 rounded-lg text-sm min-w-0"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(url)}`} aria-hidden="true" />
                <span className="sr-only">{statuses[url] === 'connected' ? t('ui.relay.connected') : statuses[url] === 'connecting' ? t('ui.relay.connecting') : t('ui.relay.error')}</span>
                <span className="text-gray-700 dark:text-gray-200 truncate text-xs sm:text-sm">{hostOf(url)}</span>
                <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-primary/15 dark:bg-purple-500/20 text-primary dark:text-purple-300">
                  Flectos Inbox{retentionDays != null ? ` · ${t('settings.relays.retentionDays', { count: retentionDays })}` : ''}
                </span>
              </div>
              <Icon name="lock" className="w-4 h-4 shrink-0 text-gray-300 dark:text-gray-600" />
            </li>
          ))}
        </ul>
      </div>
      {confirmReset && (
        <ConfirmModal
          title={t('ui.confirm.resetRelays.title')}
          body={t('ui.confirm.resetRelays.body')}
          confirmLabel={t('ui.confirm.resetRelays.action')}
          cancelLabel={t('ui.confirm.cancel')}
          onConfirm={() => {
            setConfirmReset(false)
            resetToDefaults()
          }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  )
}
