import { Modal } from '../ui/Modal'
import { useCallStore } from '../../store/callStore'
import { useTranslation } from '../../i18n'

// "Sempre relay" acceso, relay che non risponde: la chiamata (o la risposta) è
// stata fermata PRIMA di aprire qualunque connessione. Qui l'utente sceglie.
//
// Il pulsante evidenziato è Annulla: la scelta sicura deve essere la più facile
// da toccare. Procedere è possibile, ma con la conseguenza scritta sotto, in
// parole che non chiedono di sapere cos'è un relay (decisione D1, testo "A").

export function RelayBlockedModal() {
  const { t } = useTranslation()
  const blocked = useCallStore((s) => s.relayBlocked)
  const proceed = useCallStore((s) => s.proceedWithoutRelay)
  const dismiss = useCallStore((s) => s.dismissRelayBlocked)

  if (!blocked) return null
  const inEntrata = blocked.direction === 'in'

  return (
    <Modal
      onClose={dismiss}
      title={t(inEntrata ? 'calls.relayBlocked.titleIn' : 'calls.relayBlocked.titleOut')}
      footer={
        <div className="space-y-2">
          <div className="flex gap-3">
            <button
              onClick={() => { void proceed() }}
              className="flex-1 py-2.5 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
            >
              {t(inEntrata ? 'calls.relayBlocked.proceedIn' : 'calls.relayBlocked.proceedOut')}
            </button>
            <button
              onClick={dismiss}
              autoFocus
              className="flex-1 py-2.5 touch:min-h-11 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-light transition-colors"
            >
              {t('calls.relayBlocked.cancel')}
            </button>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            {t(inEntrata ? 'calls.relayBlocked.noteIn' : 'calls.relayBlocked.noteOut')}
          </p>
        </div>
      }
    >
      <p className="p-5 text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
        {t(inEntrata ? 'calls.relayBlocked.bodyIn' : 'calls.relayBlocked.bodyOut')}
      </p>
    </Modal>
  )
}
