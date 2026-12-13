import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** Dopo l'ultimo gesto, per quanto uno scroll conta ancora come dell'utente:
 * copre l'inerzia di iOS, che continua a scorrere dopo che il dito si e' alzato. */
export const USER_SCROLL_WINDOW_MS = 1500

/**
 * Distingue gli scorrimenti FATTI DALL'UTENTE da quelli automatici.
 *
 * L'evento `scroll` non lo dice: lo emettono allo stesso modo il dito, la
 * rotella, e ogni `scrollTop=` del codice (atterraggio, correzione delle
 * altezze misurate dalla lista virtuale, immagini che finiscono di caricare).
 * Contare questi ultimi come dell'utente faceva credere alla chat che si stesse
 * leggendo lo storico: smetteva di seguire gli ultimi messaggi e ricentrava la
 * pagina a meta' conversazione. Su iPhone, dove Safari consegna gli eventi
 * scroll in ritardo e le immagini cambiano altezza piu' tardi, succedeva quasi
 * sempre all'apertura di una chat lunga.
 *
 * Qui conta come dell'utente solo uno scroll vicino a un gesto vero: tocco,
 * rotella, tastiera, clic sulla barra di scorrimento.
 */
export interface ScrollIntent { isUser(): boolean; clear(): void; dispose(): void }

/** Ascolta i gesti su `el`. Separato dall'hook per poterlo provare senza React. */
export function createScrollIntent(el: EventTarget, now: () => number = Date.now): ScrollIntent {
  let last = Number.NEGATIVE_INFINITY
  let touching = false
  const mark = () => { last = now() }
  const down = () => { touching = true; mark() }
  const up = () => { touching = false; mark() }
  const clear = () => { touching = false; last = Number.NEGATIVE_INFINITY }
  const key = (e: Event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes((e as KeyboardEvent).key)) mark()
  }
  const listeners: [string, (e: Event) => void][] = [
    ['touchstart', down], ['touchmove', mark], ['touchend', up], ['touchcancel', up],
    ['wheel', mark], ['pointerdown', mark], ['keydown', key],
  ]
  for (const [type, fn] of listeners) el.addEventListener(type, fn, { passive: true })
  return {
    isUser: () => touching || now() - last < USER_SCROLL_WINDOW_MS,
    clear,
    dispose: () => { for (const [type, fn] of listeners) el.removeEventListener(type, fn) },
  }
}

export function useUserScrollIntent(scrollRef: RefObject<HTMLElement>, now: () => number = Date.now) {
  const intent = useRef<ScrollIntent | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const created = createScrollIntent(el, now)
    intent.current = created
    // Se l'utente tocca il composer (fuori dalla lista messaggi) subito dopo
    // aver scorso in fondo, azzeriamo subito la finestra d'inerzia: lo shrink
    // causato dalla tastiera non deve contare come scroll manuale verso l'alto.
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !el.contains(e.target)) {
        created.clear()
      }
    }
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      created.dispose()
      if (intent.current === created) intent.current = null
    }
  }, [scrollRef, now])
  /** True se lo scroll in corso nasce da un gesto dell'utente. */
  return useCallback(() => intent.current?.isUser() ?? false, [])
}

/** Decisione di uno scroll della chat, pura: cosa fare della finestra. */
export function scrollDecision(o: {
  user: boolean; scrollTop: number; fromBottom: number; bottomThreshold: number; edge: number
  loading: boolean; hasOlder: boolean; hasNewer: boolean
}): { atBottom: boolean; following?: boolean; extend?: 'older' | 'newer' } {
  const atBottom = o.fromBottom < o.bottomThreshold
  const out: { atBottom: boolean; following?: boolean; extend?: 'older' | 'newer' } = { atBottom }
  // Smettere di seguire gli ultimi messaggi e' una scelta dell'utente; tornarci
  // in fondo, in qualunque modo, la ripristina.
  if (atBottom || o.user) out.following = atBottom
  // Caricamento continuo: solo su gesto, mai durante l'atterraggio.
  if (o.user && !o.loading) {
    if (o.scrollTop < o.edge && o.hasOlder) out.extend = 'older'
    else if (o.fromBottom < o.edge && o.hasNewer) out.extend = 'newer'
  }
  return out
}
