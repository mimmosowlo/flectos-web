import { useId, useRef } from 'react'
import { useDeliveryTraceStore } from '../../store/deliveryTraceStore'
import { useTranslation } from '../../i18n'
import { useDialogFocus } from '../ui/useDialogFocus'

interface Props {
  /** id del messaggio così com'è salvato in chat. */
  messageId: string
  isOwn: boolean
  onClose: () => void
}

const short = (url: string) => url.replace(/^wss:\/\//, '').replace(/\/$/, '')

/**
 * Dove è passato questo messaggio: su quali relay è stato pubblicato e con che
 * esito, e da quali è arrivato.
 *
 * Risponde a una domanda che altrimenti richiede la console del browser, "è
 * finito sull'inbox del destinatario?", e che senza risposta rende un push
 * mancante indistinguibile da un relay che ha rifiutato in silenzio.
 */
export function DeliveryDetails({ messageId, isOwn, onClose }: Props) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogFocus(dialogRef, onClose)
  // Sottoscritto allo store: la traccia si popola quando i relay rispondono, cioè
  // spesso DOPO l'apertura del pannello. Leggendola una volta sola resterebbe vuota.
  const traces = useDeliveryTraceStore((s) => s.traces)
  const aliases = useDeliveryTraceStore((s) => s.aliases)
  // Stessa precedenza di deliveryTraceStore.get: l'alias PRIMA dell'id diretto,
  // altrimenti su un messaggio inviato si mostrerebbe la copia per sé.
  const aliased = aliases[messageId]
  const trace = (aliased ? traces[aliased] : undefined) ?? traces[messageId]

  const sent = trace?.sent ?? []
  const seen = trace?.seen ?? []
  const accepted = sent.filter((o) => o.ok).length

  return (
    <div
      className="fixed inset-0 desktop-below-titlebar z-[60] flex items-end sm:items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border p-5 max-h-[80dvh] overflow-y-auto focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 id={titleId} className="font-semibold text-gray-900 dark:text-gray-100">{t('chat.delivery.title')}</h3>
          <button
            onClick={onClose}
            className="text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
          >
            {t('chat.action.close')}
          </button>
        </div>

        {isOwn && (
          <section className="mb-5">
            <h4 className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
              {t('chat.delivery.dmRelays')}
            </h4>
            {!trace?.discovery ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('chat.delivery.noData')}</p>
            ) : trace.discovery.relays.length === 0 ? (
              <p className="text-sm text-amber-600">
                {t('chat.delivery.noneFound', { source: trace.discovery.source })}
              </p>
            ) : (
              <ul className="space-y-1 mb-1">
                {trace.discovery.relays.map((r) => (
                  <li key={r} className="text-sm text-gray-800 dark:text-gray-200 truncate">
                    {short(r)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {isOwn && (
          <section className="mb-5">
            <h4 className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
              {t('chat.delivery.published')}
              {sent.length > 0
                ? ` ${t('chat.delivery.accepted', { accepted, total: sent.length })}`
                : ''}
            </h4>
            {sent.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('chat.delivery.noDataSent')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {sent.map((o) => (
                  <li key={o.relay} className="flex items-start gap-2 text-sm">
                    <span className={o.ok ? 'text-green-600' : 'text-red-500'}>
                      {o.ok ? '✓' : '✗'}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate text-gray-800 dark:text-gray-200">
                        {short(o.relay)}
                      </span>
                      {o.reason && (
                        <span className="block text-xs text-red-500 break-words">{o.reason}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section>
          <h4 className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
            {t('chat.delivery.receivedBy')}
          </h4>
          {seen.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {isOwn
                ? t('chat.delivery.copyNotBack')
                : t('chat.delivery.noDataLocal')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {seen.map((r) => (
                <li key={r} className="text-sm text-gray-800 dark:text-gray-200 truncate">
                  {short(r)}
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="mt-5 text-xs text-gray-500 dark:text-gray-400">
          {t('chat.delivery.tracesInMemory')}
        </p>
      </div>
    </div>
  )
}
