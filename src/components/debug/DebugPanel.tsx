import { useDebugStore } from '../../store/debugStore'
import { useTranslation } from '../../i18n'

// Sessione 19: pannello diagnostico per BUG-20. Visibile dentro l'app,
// non richiede la console del browser. Mostra ogni kind:1059 ricevuto
// e se è arrivato 'live' (post-EOSE, consegna realtime ok) o 'stored'
// (solo storico). Apribile da un bottone discreto in ChatLayout.
// Sessione 20: aggiunto blocco AUTH NIP-42 per-relay + metodo di login,
// per diagnosticare BUG-20 dall'iPad senza console.

interface Props {
  onClose: () => void
}

export function DebugPanel({ onClose }: Props) {
  const { t, locale } = useTranslation()
  const { events, logs, eosePassed, authMethod, relays, clear } = useDebugStore()

  const liveCount = events.filter(e => e.phase === 'live').length
  const storedCount = events.filter(e => e.phase === 'stored').length

  const authMethodLabel =
    authMethod === 'privkey' ? t('debug.method.privkey')
    : authMethod === 'worker' ? t('debug.method.worker')
    : authMethod === 'nip07' ? t('debug.method.nip07')
    : authMethod === 'nip46' ? t('debug.method.nip46')
    : t('debug.method.none')

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end md:items-center justify-center p-0 md:p-4">
      <div className="bg-white dark:bg-amoled-surface w-full md:max-w-lg md:rounded-2xl border border-gray-200 dark:border-amoled-border max-h-[85vh] flex flex-col">

        <div className="px-4 py-3 border-b border-gray-100 dark:border-amoled-border flex items-center justify-between shrink-0">
          <h2 className="font-semibold text-sm text-gray-900 dark:text-gray-100">
            {t('debug.title')}
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={clear}
              className="text-xs px-2 py-1 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
            >
              {t('debug.clear')}
            </button>
            <button
              onClick={onClose}
              className="text-xs px-2 py-1 rounded-lg bg-purple-600 text-white hover:bg-purple-700"
            >
              {t('ui.modal.close')}
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-gray-100 dark:border-amoled-border shrink-0 grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{liveCount}</p>
            <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase">{t('debug.live')}</p>
          </div>
          <div>
            <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{storedCount}</p>
            <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase">{t('debug.stored')}</p>
          </div>
          <div>
            <p className={`text-lg font-bold ${eosePassed ? 'text-green-500' : 'text-gray-400'}`}>
              {t(eosePassed ? 'debug.yes' : 'debug.no')}
            </p>
            <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase">EOSE</p>
          </div>
        </div>

        {/* Sessione 20 (BUG-20): stato AUTH NIP-42 per relay */}
        <div className="px-4 py-3 border-b border-gray-100 dark:border-amoled-border shrink-0">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase">AUTH NIP-42</p>
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                authMethod === 'none'
                  ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400'
                  : 'bg-gray-100 text-gray-600 dark:bg-amoled-elevated dark:text-gray-300'
              }`}
            >
              {t('debug.authMethod', { name: authMethodLabel })}
            </span>
          </div>
          {authMethod === 'none' && (
            <p className="text-[11px] text-red-600 dark:text-red-400 mb-2">
              {t('debug.authNone')}
            </p>
          )}
          {relays.length === 0 ? (
            <p className="text-[11px] text-gray-400 dark:text-gray-600">
              {t('debug.noSubscription')}
            </p>
          ) : (
            <div className="space-y-1">
              {relays.map((r) => {
                const color =
                  r.auth === 'ok' ? 'text-green-600 dark:text-green-400'
                  : r.auth === 'failed' ? 'text-red-600 dark:text-red-400'
                  : r.auth === 'requested' ? 'text-amber-600 dark:text-amber-400'
                  : 'text-gray-400 dark:text-gray-600'
                const tag =
                  r.auth === 'ok' ? t('debug.tag.ok')
                  : r.auth === 'failed' ? t('debug.tag.failed')
                  : r.auth === 'requested' ? t('debug.tag.requested')
                  : t('debug.tag.none')
                return (
                  <div key={r.url} className="flex items-start justify-between text-[11px] font-mono">
                    <span className="text-gray-700 dark:text-gray-300 break-all mr-2">
                      {r.url.replace('wss://', '')}
                    </span>
                    <span className={`font-bold shrink-0 ${color}`}>{tag}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {events.length === 0 ? (
            <p className="text-xs text-gray-400 dark:text-gray-600 text-center py-6">
              {t('debug.noEvents')}
            </p>
          ) : (
            events.map((e, i) => (
              <div
                key={e.id + i}
                className="text-xs font-mono p-2 rounded-lg bg-gray-50 dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border"
              >
                <span
                  className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold mr-2 ${
                    e.phase === 'live'
                      ? 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                  }`}
                >
                  {e.phase.toUpperCase()}
                </span>
                <span className="text-gray-700 dark:text-gray-300">id={e.id.slice(0, 12)}</span>
                <br />
                <span className="text-gray-400 dark:text-gray-600">
                  {t('debug.received', {
                    time: new Date(e.receivedAt * 1000).toLocaleTimeString(locale),
                    mins: Math.round((e.receivedAt - e.createdAt) / 60),
                    relay: e.relayHint,
                  })}
                </span>
              </div>
            ))
          )}

          {logs.length > 0 && (
            <div className="pt-2 mt-2 border-t border-gray-100 dark:border-amoled-border">
              <p className="text-[10px] text-gray-400 dark:text-gray-600 uppercase mb-1">{t('debug.log')}</p>
              {logs.map((l, i) => (
                <p key={i} className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                  {new Date(l.ts * 1000).toLocaleTimeString(locale)}, {l.text}
                </p>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  )
}
