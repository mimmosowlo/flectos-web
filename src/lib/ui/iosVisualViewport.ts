export interface IosViewportInput {
  innerHeight: number
  vvHeight: number
  vvOffsetTop: number
  vvScale: number
  editableFocused: boolean
}

export interface IosViewportState {
  kbOpen: boolean
  appHeightPx: number | null
  appTopPx: number | null
}

/**
 * Rileva se il focus corrente è su un campo che può tenere aperta la tastiera
 * virtuale iOS. Se nessun campo è focalizzato, la tastiera è certamente chiusa:
 * questo impedisce falsi positivi quando la barra Safari si ri-espande dopo la
 * chiusura della tastiera (~110–130px di differenza con innerHeight).
 */
export function isEditableElement(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'hidden', 'color'].includes(type)
  }
  return (el as HTMLElement).isContentEditable === true
}

/**
 * Calcola geometria del visual viewport su iOS Safari / PWA.
 *
 * Quando iOS apre la tastiera virtuale su un input in basso (es. il composer),
 * Safari:
 * 1) riduce `visualViewport.height` (~460px), lasciando `100dvh` all'altezza intera;
 * 2) fa pan del visual viewport verso il basso (`visualViewport.offsetTop` ~340px)
 *    per tenere l'input visibile, senza cambiare `window.scrollY`.
 *
 * Ancorando `#root` (`position: fixed`) a `top = vv.offsetTop` e
 * `height = vv.height` mentre la tastiera è aperta, l'app coincide al pixel con
 * il rettangolo visibile sopra la tastiera. Alla chiusura della tastiera
 * (`editableFocused = false`), forziamo il reset a `top = 0` e all'altezza
 * piena del viewport così non rimane nessuno spazio bianco residuo.
 */
export function computeIosViewportState(input: IosViewportInput): IosViewportState {
  const { innerHeight, vvHeight, vvOffsetTop, vvScale, editableFocused } = input
  // Durante un pinch-zoom utente non interferiamo con il pan della pagina.
  if (!Number.isFinite(vvHeight) || vvHeight <= 0 || vvScale > 1.01) {
    return { kbOpen: false, appHeightPx: null, appTopPx: null }
  }
  const delta = innerHeight - vvHeight
  // La tastiera iOS è aperta solo se un campo modificabile ha focus E il viewport
  // visibile si è ridotto ben oltre l'altezza della barra Safari (>140px, oppure
  // >60px con pan esplicito del visualViewport).
  const kbOpen = editableFocused && (delta > 140 || (delta > 60 && vvOffsetTop > 0))
  if (kbOpen) {
    return {
      kbOpen: true,
      appHeightPx: Math.max(200, Math.round(vvHeight)),
      appTopPx: Math.max(0, Math.round(vvOffsetTop)),
    }
  }
  // Tastiera chiusa: nessuna altezza JS inline. Su iOS `#root` torna subito a
  // `position: fixed; inset: 0; height: auto` così riempie sempre il 100% dello
  // schermo senza poter restare bloccato su un `vv.height` stantio o a metà animazione.
  return { kbOpen: false, appHeightPx: null, appTopPx: null }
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

  const resetViewportScroll = () => {
    win.scrollTo(0, 0)
    if (root.scrollTop !== 0) root.scrollTop = 0
    if (doc.body && doc.body.scrollTop !== 0) doc.body.scrollTop = 0
  }

  const sync = (forceScrollReset = false) => {
    const editableFocused = isEditableElement(doc.activeElement)
    const state = computeIosViewportState({
      innerHeight: win.innerHeight,
      vvHeight: vv.height,
      vvOffsetTop: vv.offsetTop,
      vvScale: vv.scale ?? 1,
      editableFocused,
    })

    if (state.kbOpen && state.appHeightPx != null && state.appTopPx != null) {
      root.dataset.kb = '1'
      root.style.setProperty('--app-height', `${state.appHeightPx}px`)
      root.style.setProperty('--app-top', `${state.appTopPx}px`)
      wasKbOpen = true
    } else {
      delete root.dataset.kb
      root.style.removeProperty('--app-top')
      root.style.removeProperty('--app-height')
      // Su iOS Safari `window.scrollY` resta spesso 0 anche quando `vv.offsetTop`
      // è bloccato > 0 dopo la chiusura della tastiera: `window.scrollTo(0, 0)`
      // incondizionato forza WebKit a riallineare il visualViewport a top=0 e
      // rimuovere la fascia bianca lasciata in fondo dalla tastiera.
      if (wasKbOpen || forceScrollReset || vv.offsetTop > 0 || win.scrollY !== 0) {
        resetViewportScroll()
      }
      if (!editableFocused) {
        wasKbOpen = false
      }
    }
  }

  const onEvent = () => sync(false)

  const scheduleSyncs = (delays: number[], forceScrollReset: boolean) => {
    clearTimers()
    for (const ms of delays) {
      timers.push(win.setTimeout(() => sync(forceScrollReset), ms))
    }
  }

  const onFocusIn = (e: FocusEvent) => {
    if (isEditableElement(e.target as Element | null)) {
      // L'animazione di apertura tastiera iOS può spostare `offsetTop` dopo `resize`.
      scheduleSyncs([50, 150, 350], false)
    }
  }

  const onFocusOut = () => {
    // Attende 50ms prima del primo sync (evita flicker quando "Invia" rifocalizza
    // subito il composer), poi riallinea per tutta la durata della chiusura iOS
    // (250–500ms) anche se Safari non emette un ultimo evento `visualViewport.resize`.
    scheduleSyncs([50, 200, 400, 650], true)
  }

  sync(false)
  vv.addEventListener('resize', onEvent)
  vv.addEventListener('scroll', onEvent)
  win.addEventListener('resize', onEvent)
  win.addEventListener('scroll', onEvent, { passive: true })
  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('focusout', onFocusOut)

  return () => {
    clearTimers()
    vv.removeEventListener('resize', onEvent)
    vv.removeEventListener('scroll', onEvent)
    win.removeEventListener('resize', onEvent)
    win.removeEventListener('scroll', onEvent)
    doc.removeEventListener('focusin', onFocusIn)
    doc.removeEventListener('focusout', onFocusOut)
  }
}
