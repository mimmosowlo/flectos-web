import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { useTranslation } from '../../i18n'
import { useDialogFocus } from './useDialogFocus'
import { prefersReducedMotion, resolveExitDelay } from '../../hooks/usePresence'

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
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const closeTimerRef = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  const requestClose = useCallback(() => {
    if (closingRef.current) return
    const delay = resolveExitDelay(150, prefersReducedMotion())
    if (delay === 0 || typeof window === 'undefined') {
      closingRef.current = true
      onCloseRef.current()
      return
    }
    closingRef.current = true
    setClosing(true)
    closeTimerRef.current = window.setTimeout(() => onCloseRef.current(), delay)
  }, [])

  useDialogFocus(dialogRef, requestClose)

  // Portal su document.body: così il `fixed inset-0` è ancorato al viewport e
  // NON viene intrappolato da un ancestor con backdrop-filter/transform/filter
  // (es. l'header sticky con backdrop-blur che confinava il DonateModal). #P1
  return createPortal(
    <div
      className={`fixed inset-0 ios-viewport-fixed desktop-below-titlebar z-50 flex items-end sm:items-center justify-center bg-black/45 dark:bg-black/75 backdrop-blur-[3px] p-0 sm:p-4 ${
        closing ? 'motion-backdrop-out pointer-events-none' : 'motion-backdrop-in'
      }`}
      onClick={requestClose}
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
          border border-obsidian-line/70 dark:border-amoled-border
          shadow-modal-light dark:shadow-modal-dark
          rounded-t-[22px] sm:rounded-2xl
          ${closing ? 'motion-modal-out' : 'motion-modal-in'}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sm:hidden mx-auto mt-2.5 mb-0.5 h-1 w-9 rounded-full bg-gray-300/90 dark:bg-white/15 shrink-0"
          aria-hidden="true"
        />
        {title != null && (
          <div className="flex items-center gap-3 px-5 py-4 border-b border-obsidian-line/60 dark:border-amoled-border shrink-0">
            {onBack && (
              <button
                onClick={onBack}
                aria-label={t('ui.modal.back')}
                className="shrink-0 -ml-1 w-9 h-9 touch:w-11 touch:h-11 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-elevated active:scale-95 transition-[color,background-color,transform] duration-150"
              >
                <Icon name="back" className="w-5 h-5" />
              </button>
            )}
            <h2 id={titleId} className="flex-1 min-w-0 truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
              {title}
            </h2>
            {headerExtra}
            <button
              onClick={requestClose}
              aria-label={t('ui.modal.close')}
              className="shrink-0 -mr-1 w-9 h-9 touch:w-11 touch:h-11 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-elevated active:scale-95 transition-[color,background-color,transform] duration-150"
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
            className="shrink-0 border-t border-obsidian-line/60 dark:border-amoled-border px-5 py-3"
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
