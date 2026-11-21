import { useEffect, useRef, type RefObject } from 'react'
import { createDialogStack, FOCUSABLE_SELECTOR, nextFocusTarget } from './dialogFocus'

const dialogs = createDialogStack<object>()

// Ultimi due elementi che hanno avuto il focus. Serve quando un figlio del
// dialog si prende il focus con autoFocus: React lo fa PRIMA che l'effetto qui
// sotto parta, e senza questa traccia l'elemento "precedente" sarebbe il campo
// stesso, sparito alla chiusura. Un solo listener per tutta l'app.
let lastFocus: HTMLElement | null = null
let priorFocus: HTMLElement | null = null
let tracking = false
function trackFocus(): void {
  if (tracking || typeof document === 'undefined') return
  tracking = true
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.addEventListener('focusin', (e) => {
    if (!(e.target instanceof HTMLElement) || e.target === lastFocus) return
    priorFocus = lastFocus
    lastFocus = e.target
  }, true)
}
trackFocus()

function visibleFocusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]'),
  )
}

/**
 * Comportamento da dialog accessibile per l'elemento in `ref`:
 * - all'apertura porta il focus dentro (se un figlio non l'ha gia' preso, per
 *   esempio con autoFocus, va sul dialog stesso, che lo screen reader annuncia
 *   col suo nome);
 * - Tab e Maiusc+Tab girano solo fra gli elementi del dialog;
 * - Esc chiama `onEscape`, se c'e';
 * - alla chiusura il focus torna all'elemento che l'aveva prima.
 * Con dialog annidati vale solo per quello in cima.
 *
 * L'elemento deve avere `tabIndex={-1}` per poter ricevere il focus.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, onEscape?: () => void): void {
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const token = {}
    dialogs.push(token)
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previous = active && root.contains(active) ? priorFocus : active
    if (!root.contains(document.activeElement)) root.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (!dialogs.isTop(token)) return
      if (e.key === 'Escape' && onEscapeRef.current) {
        e.stopPropagation()
        onEscapeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const target = nextFocusTarget(visibleFocusables(root), root.contains(active) ? active : null, e.shiftKey)
      if (target) {
        e.preventDefault()
        target.focus()
      } else if (!root.contains(active)) {
        e.preventDefault()
        root.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      dialogs.remove(token)
      if (previous && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [ref])
}
