import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useRelayStatusStore } from '../../store/relayStatusStore'
import type { RelayStatus } from '../../store/relayStatusStore'
import { useTranslation, type TranslationKey } from '../../i18n'
import { usePresence } from '../../hooks/usePresence'

function statusDot(status: RelayStatus | undefined) {
  if (status === 'connected') return 'bg-green-500'
  if (status === 'connecting') return 'bg-yellow-400'
  return 'bg-red-500'
}

function statusLabel(status: RelayStatus | undefined, t: (k: TranslationKey) => string) {
  if (status === 'connected') return t('ui.relay.connected')
  if (status === 'connecting') return t('ui.relay.connecting')
  return t('ui.relay.error')
}

function hostOf(url: string): string {
  try { return new URL(url).host } catch { return url }
}

export function RelayStatusBar() {
  const { t } = useTranslation()
  const relays = useRelayStore((s) => s.relays)
  // Relay gestiti da servizi (l'inbox Flectos quando attivo): vivono nei
  // dmRelayExtras, NON nel pool generale (NIP-42 + reader dedicato). Li mostriamo
  // qui come in Impostazioni, così la lista della chat e quella dei relay attivi
  // combaciano.
  const managed = useSettingsStore((s) => s.dmRelayExtras)
  const statuses = useRelayStatusStore((s) => s.statuses)
  const [open, setOpen] = useState(false)
  const popover = usePresence(open, 120)
  const ref = useRef<HTMLDivElement>(null)

  // Conteggio onesto: sia i relay generali sia quelli gestiti (inbox) usano lo
  // stato reale del relayStatusStore. L'inbox riporta 'connected' solo dopo NIP-42.
  const connected = [...relays, ...managed].filter((u) => statuses[u] === 'connected').length
  const total = relays.length + managed.length
  const allOk = total > 0 && connected === total
  const allDown = connected === 0

  const color = allOk ? 'bg-green-500' : allDown ? 'bg-red-500' : 'bg-yellow-400'

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(v => !v)}
        className="flex items-center gap-1.5 px-2 py-1 touch:min-h-11 touch:px-3 rounded-md hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
        aria-expanded={open}
        aria-label={t('ui.relay.ariaCount', { connected, total })}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${color} ${allOk ? 'shadow-[0_0_6px_rgba(34,197,94,0.55)]' : 'animate-pulse'}`} />
        <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{t('ui.relay.count', { connected, total })}</span>
        <Icon name="chevronDown" className={`w-3.5 h-3.5 text-gray-400 dark:text-gray-600 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {popover.mounted && (
        <div className={`absolute left-0 top-full mt-1 z-50 origin-top-left bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-2 min-w-[260px] max-w-[calc(100vw-1.5rem)] ${
          popover.state === 'closing' ? 'motion-popover-out pointer-events-none' : 'motion-popover-in'
        }`}>
          <p className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            {t('ui.relay.configured')}
          </p>
          {relays.map((url) => {
            const s = statuses[url]
            return (
              <div key={url} className="flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 dark:hover:bg-amoled-muted">
                <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(s)} ${s !== 'connected' ? 'animate-pulse' : ''}`} />
                <span className="flex-1 text-xs text-gray-700 dark:text-gray-300 truncate font-mono">{url}</span>
                <span className={`text-xs shrink-0 ${s === 'connected' ? 'text-green-600 dark:text-green-400' : s === 'connecting' ? 'text-yellow-600 dark:text-yellow-400' : 'text-red-500 dark:text-red-400'}`}>
                  {statusLabel(s, t)}
                </span>
              </div>
            )
          })}

          {/* Relay gestiti (inbox Flectos): read-only, si disattivano dalla sezione
              Inbox relay in Impostazioni. Mostrati anche qui per allineare le liste. */}
          {managed.length > 0 && (
            <>
              <p className="px-3 pt-2 pb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {t('ui.relay.services')}
              </p>
              {managed.map((url) => {
                const s = statuses[url]
                return (
                  <div key={url} className="flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 dark:hover:bg-amoled-muted">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(s)} ${s !== 'connected' ? 'animate-pulse' : ''}`} aria-hidden="true" />
                    <span className="sr-only">{statusLabel(s, t)}</span>
                    <span className="flex-1 text-xs text-gray-700 dark:text-gray-300 truncate font-mono">{hostOf(url)}</span>
                    <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-primary/15 dark:bg-purple-500/20 text-primary dark:text-purple-300">
                      {t('ui.relay.inbox')}
                    </span>
                  </div>
                )
              })}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// Banner compatto per mobile (dove la sidebar con RelayStatusBar è nascosta
// quando una chat è aperta): avvisa se il browser è offline o tutti i relay
// configurati sono caduti (escluso lo stato iniziale 'connecting' per evitare
// falsi lampeggi all'avvio).
export function MobileOfflineBanner() {
  const { t } = useTranslation()
  const relays = useRelayStore((s) => s.relays)
  const managed = useSettingsStore((s) => s.dmRelayExtras)
  const statuses = useRelayStatusStore((s) => s.statuses)
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )

  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const allUrls = [...relays, ...managed]
  const total = allUrls.length
  const connected = allUrls.filter((u) => statuses[u] === 'connected').length
  const anyConnectingOrInit = allUrls.some((u) => statuses[u] === 'connecting' || statuses[u] === undefined)
  const allRelaysDown = total > 0 && connected === 0 && !anyConnectingOrInit

  if (online && !allRelaysDown) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="motion-banner-in flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200/80 dark:border-amber-900/50 text-amber-800 dark:text-amber-300 text-xs"
    >
      <span className="w-2 h-2 rounded-full bg-red-500 shrink-0 animate-pulse" aria-hidden="true" />
      <span className="truncate">{online ? t('ui.relay.allDown') : t('ui.relay.offline')}</span>
    </div>
  )
}
