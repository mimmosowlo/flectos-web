import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { useTranslation } from '../../i18n'
import { useDialogFocus } from './useDialogFocus'

interface ModalProps {
  onClose: () => void
  /** Titolo nell'header sticky. Se omesso, l'header (e la ✕) non viene mostrato. */
  title?: ReactNode
  children: ReactNode
  /** Contenuto pinnato in fondo (es. azioni Annulla/Conferma), non scrolla via. */
  footer?: ReactNode
  /** Classe Tailwind per la larghezza massima su desktop. Default max-w-sm. */
  maxWidth?: string
  /** Slot opzionale a sinistra della ✕ nell'header (es. badge, link). */
  headerExtra?: ReactNode
  /** Se presente, mostra un ← prima del titolo (navigazione interna allo stack). */
  onBack?: () => void
  /**
   * Altezza minima del dialog (classe Tailwind, es. `min-h-[70dvh]`).
   *
   * Va sul DIALOG e non sul contenuto: il corpo è `flex-1 overflow-y-auto`,
   * quindi un min-height lì dentro crea solo area scrollabile e non alza il
   * pannello. Serve ai modali a schede, dove sezioni di lunghezza diversa
   * farebbero saltare l'altezza a ogni cambio, spostando sotto le dita quello
   * che si stava per toccare.
   */
  minHeight?: string
}

/**
 * Shell unica per tutti i modali dell'app.
 *
 * Garantisce un comportamento coerente e robusto su ogni dispositivo:
 * - chiusura via tap sul backdrop, via ✕ sempre visibile (header sticky) e via Esc
 * - body scrollabile con altezza limitata a 92dvh (dvh, non vh: su iOS/Android
 *   vh include la zona dietro la barra del browser → il modale sforerebbe)
 * - bottom-sheet ancorato in basso su mobile (raggiungibile col pollice),
 *   card centrata su desktop
 * - safe-area-inset sul fondo per non finire sotto la home bar di iOS
 * - dialog accessibile: nome dal titolo (aria-labelledby), focus portato
 *   dentro all'apertura, intrappolato con Tab, restituito alla chiusura; con
 *   modali annidati Esc chiude solo quello in cima (useDialogFocus)
 */
export function Modal({ onClose, title, children, footer, maxWidth = 'max-w-sm', headerExtra, onBack, minHeight = '' }: ModalProps) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogFocus(dialogRef, onClose)

  // Portal su document.body: così il `fixed inset-0` è ancorato al viewport e
  // NON viene intrappolato da un ancestor con backdrop-filter/transform/filter
  // (es. l'header sticky con backdrop-blur che confinava il DonateModal). #P1
  return createPortal(
    <div
      className="fixed left-0 right-0 z-50 flex items-end sm:items-center justify-center bg-black/40 dark:bg-black/70 p-0 sm:p-4"
      style={{ top: 'var(--app-top, 0px)', height: 'var(--app-height, 100dvh)' }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title != null ? titleId : undefined}
        tabIndex={-1}
        className={`
          flex flex-col focus:outline-none w-full ${maxWidth} max-h-[92%] ${minHeight}
          bg-white dark:bg-amoled-surface
          dark:border dark:border-amoled-border
          shadow-xl dark:shadow-none
          rounded-t-2xl sm:rounded-2xl
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {title != null && (
          <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100 dark:border-amoled-border shrink-0">
            {onBack && (
              <button
                onClick={onBack}
                aria-label={t('ui.modal.back')}
                className="shrink-0 -ml-1 w-9 h-9 touch:w-11 touch:h-11 flex items-center justify-center rounded-lg text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
              >
                <Icon name="back" className="w-5 h-5" />
              </button>
            )}
            <h2 id={titleId} className="flex-1 min-w-0 truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
              {title}
            </h2>
            {headerExtra}
            <button
              onClick={onClose}
              aria-label={t('ui.modal.close')}
              className="shrink-0 -mr-1 w-9 h-9 touch:w-11 touch:h-11 flex items-center justify-center rounded-lg text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
            >
              <Icon name="close" className="w-5 h-5" />
            </button>
          </div>
        )}

        <div
          className="flex-1 overflow-y-auto overflow-x-hidden min-h-0"
          style={footer ? undefined : { paddingBottom: 'var(--safe-bottom, env(safe-area-inset-bottom, 0px))' }}
        >
          {children}
        </div>

        {footer && (
          <div
            className="shrink-0 border-t border-gray-100 dark:border-amoled-border px-5 py-3"
            style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
