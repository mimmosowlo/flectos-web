import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/Avatar'
import { useDialogFocus } from '../ui/useDialogFocus'
import { useCallStore } from '../../store/callStore'
import { useProfileStore } from '../../store/profileStore'
import { usePeerName } from './usePeerName'
import { useSettingsStore } from '../../store/settingsStore'
import { useRelayAvailability } from '../../lib/calls/useRelayAvailability'
import { useTranslation } from '../../i18n'

// Squillo di una chiamata in arrivo.
//
// NON usa Modal: quella shell si chiude col tap sul backdrop e con Esc, e qui
// non esiste una "chiusura neutra", o si accetta o si rifiuta, e il rifiuto
// manda un evento al chiamante. Un tap distratto sul fondo non deve poter
// rivelare che siamo online.
//
// Finché questo modale è aperto NON esiste alcuna PeerConnection e non è stato
// chiesto alcun permesso: al chiamante non è trapelato nulla, né che siamo
// online né dove siamo. Comincia tutto con "Rispondi".

export function IncomingCallModal() {
  const status = useCallStore((s) => s.status)
  const direction = useCallStore((s) => s.direction)
  const peerPubkey = useCallStore((s) => s.peerPubkey)
  const callType = useCallStore((s) => s.callType)
  const accept = useCallStore((s) => s.accept)
  const reject = useCallStore((s) => s.reject)
  const relayBlocked = useCallStore((s) => s.relayBlocked)
  const forceRelay = useSettingsStore((s) => s.callsForceRelay)
  // Un TURN dev'esserci DAVVERO: "sempre relay" senza relay non ha effetto, e
  // la sessione parte comunque in diretta.
  //
  // Si chiede SOLO mentre squilla: il modale è montato sempre, e con `true` fisso
  // ogni apertura dell'app faceva una richiesta firmata NIP-98 alle credenziali
  // TURN, cioè una richiesta di firma inattesa con estensione o bunker.
  // Serve anche solo con "sempre relay" attivo: è l'unico caso in cui il modale
  // mostra qualcosa in base alla risposta.
  const squilla = status === 'incoming' && direction === 'in' && !!peerPubkey
  const relayDisponibile = useRelayAvailability(squilla && forceRelay) === true
  const profile = useProfileStore((s) => (peerPubkey ? s.profiles[peerPubkey] : undefined))
  const nome = usePeerName(peerPubkey)

  if (status !== 'incoming' || direction !== 'in' || !peerPubkey) return null
  // Risposta fermata perché manca il relay: il dialogo di scelta sta sopra, e
  // lo squillo torna visibile con Annulla.
  if (relayBlocked) return null

  return (
    <IncomingCallDialog
      peerPubkey={peerPubkey}
      picture={profile?.picture}
      nome={nome}
      isVideo={callType === 'video'}
      relayHidden={relayDisponibile && forceRelay}
      onReject={() => void reject()}
      onAccept={() => void accept()}
    />
  )
}

function IncomingCallDialog({
  peerPubkey,
  picture,
  nome,
  isVideo,
  relayHidden,
  onReject,
  onAccept,
}: {
  peerPubkey: string
  picture?: string
  nome: string
  isVideo: boolean
  relayHidden: boolean
  onReject: () => void
  onAccept: () => void
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // Focus trap senza onEscape: Esc non deve rifiutare e rivelare presenza online.
  useDialogFocus(dialogRef)

  return createPortal(
    <div className="motion-backdrop-in fixed inset-0 desktop-below-titlebar z-[60] flex items-center justify-center bg-black/65 dark:bg-black/85 backdrop-blur-md p-4">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="motion-modal-in w-full max-w-xs rounded-3xl bg-white dark:bg-amoled-surface border border-obsidian-line/80 dark:border-purple-500/25 shadow-modal-light dark:shadow-modal-dark p-6 flex flex-col items-center gap-4 focus:outline-none"
      >
        <div className="relative flex items-center justify-center my-1">
          <span
            aria-hidden="true"
            className="motion-call-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-primary/50 dark:border-purple-400/50"
          />
          <span
            aria-hidden="true"
            className="motion-call-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-primary/40 dark:border-purple-400/40"
            style={{ animationDelay: '0.7s' }}
          />
          <div className="relative">
            <Avatar pubkey={peerPubkey} picture={picture} name={nome} size="lg" />
          </div>
        </div>

        <div className="text-center">
          <p id={titleId} className="text-base font-semibold text-gray-900 dark:text-gray-100 break-all">{nome}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 inline-flex items-center gap-1.5">
            <Icon name={isVideo ? 'video' : 'phone'} className="w-3.5 h-3.5" />
            {isVideo ? t('calls.incoming.video') : t('calls.incoming.voice')}
          </p>
        </div>

        {/* Con "sempre relay" attivo E un TURN disponibile la policy è 'relay'
            dal primo istante: candidate col nostro indirizzo non vengono
            generati, e promettere un'esposizione che non avverrà contraddice
            l'interruttore che l'utente ha acceso apposta. */}
        <p className="text-[11px] text-center text-gray-500 dark:text-gray-400 leading-relaxed">
          {relayHidden
            ? t('calls.incoming.relayNote')
            : t('calls.incoming.directNote')}
        </p>

        <div className="flex gap-3 w-full">
          <button
            onClick={onReject}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] rounded-2xl bg-red-500/10 text-red-600 dark:text-red-400 font-medium text-sm hover:bg-red-500/20 press-scale transition-colors"
          >
            <Icon name="phoneOff" className="w-4 h-4" />
            {t('calls.incoming.reject')}
          </button>
          <button
            onClick={onAccept}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] rounded-2xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg font-medium text-sm hover:brightness-110 press-scale shadow-violet-sm transition"
          >
            <Icon name={isVideo ? 'video' : 'phone'} className="w-4 h-4" />
            {t('calls.incoming.accept')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
