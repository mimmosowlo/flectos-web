// Logica pura della gestione del focus nei dialog: testabile senza DOM.
// Il collegamento a React e al documento sta in useDialogFocus.ts.

/** Elementi raggiungibili con Tab dentro un dialog. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Dove deve andare il focus premendo Tab (o Maiusc+Tab) dentro un dialog.
 *
 * `null` = lascia fare al browser (si resta comunque dentro: non si e' sul
 * bordo). Altrimenti l'elemento su cui portarlo, chiudendo il giro: dall'ultimo
 * si torna al primo e viceversa. Se il focus e' fuori dalla lista (sul dialog
 * stesso, o altrove) si entra dal bordo giusto.
 */
export function nextFocusTarget<T>(focusables: readonly T[], active: T | null, shift: boolean): T | null {
  if (focusables.length === 0) return null
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const i = active === null ? -1 : focusables.indexOf(active)
  if (i === -1) return shift ? last : first
  if (shift && i === 0) return last
  if (!shift && i === focusables.length - 1) return first
  return null
}

/**
 * Pila dei dialog aperti. Con un modale aperto sopra un altro, solo quello in
 * cima intrappola il focus e risponde a Esc: senza, Esc chiudeva tutti i
 * modali aperti in un colpo solo.
 */
export function createDialogStack<T>() {
  const stack: T[] = []
  return {
    push(item: T) { stack.push(item) },
    remove(item: T) {
      const i = stack.lastIndexOf(item)
      if (i !== -1) stack.splice(i, 1)
    },
    isTop(item: T) { return stack.length > 0 && stack[stack.length - 1] === item },
    size() { return stack.length },
  }
}
