export interface IosViewportInput {
  innerHeight: number
  vvHeight: number
  vvOffsetTop: number
  vvScale: number
}

export interface IosViewportState {
  kbOpen: boolean
  appHeightPx: number | null
  appTopPx: number | null
}

/**
 * Calcola geometria del visual viewport su iOS Safari / PWA.
 *
 * Quando iOS apre la tastiera virtuale su un input in basso (es. il composer),
 * Safari:
 * 1) riduce `visualViewport.height` (~460px), ma lascia `window.innerHeight` e
 *    `100dvh` all'altezza intera (~844px);
 * 2) fa pan del visual viewport verso il basso (`visualViewport.offsetTop` ~340px)
 *    per tenere l'input visibile, SENZA cambiare `window.scrollY` (quindi
 *    `window.scrollTo(0, 0)` non annulla il pan!).
 *
 * Se `#root` si riduce a `vv.height` restando a `top: 0`, il pan spinge l'app
 * verso l'alto e lascia 340px di vuoto grigio fra il composer e la tastiera.
 * Ancorando `#root` (`position: fixed`) a `top = vv.offsetTop` e
 * `height = vv.height`, l'app coincide al pixel con il rettangolo visibile
 * sopra la tastiera, sia in Safari (offsetTop > 0) sia in PWA (offsetTop = 0).
 */
export function computeIosViewportState(input: IosViewportInput): IosViewportState {
  const { innerHeight, vvHeight, vvOffsetTop, vvScale } = input
  // Durante un pinch-zoom utente non interferiamo con il pan della pagina.
  if (!Number.isFinite(vvHeight) || vvHeight <= 0 || vvScale > 1.01) {
    return { kbOpen: false, appHeightPx: null, appTopPx: null }
  }
  const delta = innerHeight - vvHeight
  // La toolbar Safari varia di ~50–90px; la tastiera iOS (anche landscape) è >120px,
  // oppure >60px combinata con un pan esplicito del visual viewport.
  const kbOpen = delta > 120 || (delta > 60 && vvOffsetTop > 0)
  if (!kbOpen) {
    return { kbOpen: false, appHeightPx: null, appTopPx: null }
  }
  return {
    kbOpen: true,
    appHeightPx: Math.max(200, Math.round(vvHeight)),
    appTopPx: Math.max(0, Math.round(vvOffsetTop)),
  }
}

export function installIosVisualViewportSync(
  win: Window = window,
  doc: Document = document,
): () => void {
  const vv = win.visualViewport
  if (!vv) return () => {}

  const root = doc.documentElement
  root.dataset.ios = '1'
  let timers: number[] = []
  let wasKbOpen = false

  const clearTimers = () => {
    for (const id of timers) win.clearTimeout(id)
    timers = []
  }

  const sync = () => {
    const state = computeIosViewportState({
      innerHeight: win.innerHeight,
      vvHeight: vv.height,
      vvOffsetTop: vv.offsetTop,
      vvScale: vv.scale ?? 1,
    })

    if (state.kbOpen && state.appHeightPx != null && state.appTopPx != null) {
      root.dataset.kb = '1'
      root.style.setProperty('--app-height', `${state.appHeightPx}px`)
      root.style.setProperty('--app-top', `${state.appTopPx}px`)
      wasKbOpen = true
    } else {
      delete root.dataset.kb
      root.style.removeProperty('--app-height')
      root.style.removeProperty('--app-top')
      if (wasKbOpen && win.scrollY !== 0) {
        win.scrollTo(0, 0)
      }
      wasKbOpen = false
    }
  }

  const scheduleSettledSync = () => {
    clearTimers()
    // L'animazione tastiera di iOS Safari è asincrona e talvolta l'ultimo
    // spostamento di `offsetTop` arriva dopo `resize` senza emettere `scroll`.
    timers.push(win.setTimeout(sync, 120))
    timers.push(win.setTimeout(sync, 350))
  }

  const onFocusIn = (e: FocusEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      scheduleSettledSync()
    }
  }

  const onFocusOut = () => {
    clearTimers()
    timers.push(win.setTimeout(sync, 120))
  }

  sync()
  vv.addEventListener('resize', sync)
  vv.addEventListener('scroll', sync)
  win.addEventListener('scroll', sync, { passive: true })
  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('focusout', onFocusOut)

  return () => {
    clearTimers()
    vv.removeEventListener('resize', sync)
    vv.removeEventListener('scroll', sync)
    win.removeEventListener('scroll', sync)
    doc.removeEventListener('focusin', onFocusIn)
    doc.removeEventListener('focusout', onFocusOut)
  }
}
