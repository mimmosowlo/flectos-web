import { describe, it, expect, vi, afterEach } from 'vitest'
import { computeIosViewportState, installIosVisualViewportSync } from '../iosVisualViewport'

describe('computeIosViewportState (iOS Safari keyboard & visualViewport)', () => {
  it('tastiera chiusa: lascia inset:0 / 100lvh nativo e nessuna traslazione', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 844,
        vvOffsetTop: 0,
        vvScale: 1,
        editableFocused: false,
      }),
    ).toEqual({ kbOpen: false, vvPan: false, appHeightPx: null, appTopPx: null })
  })

  it('barra indirizzi Safari ri-espansa senza pan (nessun campo focalizzato): non resta bloccato in stato tastiera', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 715,
        vvOffsetTop: 0,
        vvScale: 1,
        editableFocused: false,
      }),
    ).toEqual({ kbOpen: false, vvPan: false, appHeightPx: null, appTopPx: null })
  })

  it('pan residuo WebKit dopo chiusura tastiera (offsetTop > 1 senza focus): segna vvPan per coprire il rettangolo visibile senza fascia vuota', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 769,
        vvOffsetTop: 75,
        vvScale: 1,
        editableFocused: false,
      }),
    ).toEqual({ kbOpen: false, vvPan: true, appHeightPx: 769, appTopPx: 75 })
  })

  it('barra indirizzi Safari che cambia altezza (~70px senza pan) anche con campo focalizzato non apre stato tastiera', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 774,
        vvOffsetTop: 0,
        vvScale: 1,
        editableFocused: true,
      }),
    ).toEqual({ kbOpen: false, vvPan: false, appHeightPx: null, appTopPx: null })
  })

  it('tastiera aperta su Safari con pan del visualViewport (offsetTop > 0): ancora #root al rettangolo visibile', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 464,
        vvOffsetTop: 340,
        vvScale: 1,
        editableFocused: true,
      }),
    ).toEqual({ kbOpen: true, vvPan: false, appHeightPx: 464, appTopPx: 340 })
  })

  it('tastiera aperta in PWA standalone senza pan (offsetTop = 0): riduce solo altezza', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 464,
        vvOffsetTop: 0,
        vvScale: 1,
        editableFocused: true,
      }),
    ).toEqual({ kbOpen: true, vvPan: false, appHeightPx: 464, appTopPx: 0 })
  })

  it('offsetTop negativo da rubber-band iOS viene bloccato a 0', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 464,
        vvOffsetTop: -18,
        vvScale: 1,
        editableFocused: true,
      }),
    ).toEqual({ kbOpen: true, vvPan: false, appHeightPx: 464, appTopPx: 0 })
  })

  it('durante pinch-zoom utente (scale > 1) non interferisce con il viewport', () => {
    expect(
      computeIosViewportState({
        innerHeight: 844,
        vvHeight: 420,
        vvOffsetTop: 200,
        vvScale: 1.5,
        editableFocused: true,
      }),
    ).toEqual({ kbOpen: false, vvPan: false, appHeightPx: null, appTopPx: null })
  })
})

describe('installIosVisualViewportSync (reset dopo chiusura tastiera)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('alla chiusura tastiera rimuove data-kb/--app-height/--app-top e chiama scrollTo(0,0) anche con scrollY === 0', () => {
    vi.useFakeTimers()
    const vvListeners = new Map<string, Set<() => void>>()
    const winListeners = new Map<string, Set<() => void>>()
    const docListeners = new Map<string, Set<(e: FocusEvent) => void>>()

    const vv = {
      height: 844,
      offsetTop: 0,
      scale: 1,
      addEventListener: (type: string, fn: () => void) => {
        if (!vvListeners.has(type)) vvListeners.set(type, new Set())
        vvListeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: () => void) => {
        vvListeners.get(type)?.delete(fn)
      },
    }

    const styleMap = new Map<string, string>()
    const rootEl = {
      dataset: {} as Record<string, string>,
      scrollTop: 0,
      offsetHeight: 844,
      style: {
        setProperty: (k: string, v: string) => styleMap.set(k, v),
        removeProperty: (k: string) => styleMap.delete(k),
      },
    }
    const textareaEl = { tagName: 'TEXTAREA', getAttribute: () => null } as unknown as Element
    const bodyEl = { tagName: 'BODY', scrollTop: 0, getAttribute: () => null } as unknown as HTMLElement

    const scrollTo = vi.fn()
    const fakeWin = {
      innerHeight: 844,
      scrollY: 0,
      visualViewport: vv,
      navigator: { standalone: true },
      matchMedia: () => ({ matches: true }),
      scrollTo,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type: string, fn: () => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set())
        winListeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: () => void) => {
        winListeners.get(type)?.delete(fn)
      },
    } as unknown as Window

    const fakeDoc = {
      documentElement: rootEl,
      body: bodyEl,
      activeElement: bodyEl as Element | null,
      addEventListener: (type: string, fn: (e: FocusEvent) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set())
        docListeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: (e: FocusEvent) => void) => {
        docListeners.get(type)?.delete(fn)
      },
    } as unknown as Document

    const cleanup = installIosVisualViewportSync(fakeWin, fakeDoc)
    expect(rootEl.dataset.ios).toBe('1')
    expect(rootEl.dataset.iosStandalone).toBe('1')
    expect(rootEl.dataset.kb).toBeUndefined()

    // 1. Utente tocca il composer: tastiera aperta con pan Safari (offsetTop=340)
    ;(fakeDoc as { activeElement: Element | null }).activeElement = textareaEl
    vv.height = 464
    vv.offsetTop = 340
    for (const fn of vvListeners.get('resize') ?? []) fn()
    expect(rootEl.dataset.kb).toBe('1')
    expect(styleMap.get('--app-height')).toBe('464px')
    expect(styleMap.get('--app-top')).toBe('340px')

    // 2. Utente chiude la tastiera: activeElement torna a body; se WebKit lascia
    //    temporaneamente offsetTop=75, vvPan tiene coperto lo schermo mentre scrollTo(0,0) gira
    ;(fakeDoc as { activeElement: Element | null }).activeElement = bodyEl
    vv.height = 769
    vv.offsetTop = 75
    for (const fn of docListeners.get('focusout') ?? []) fn({} as FocusEvent)

    vi.advanceTimersByTime(50)
    expect(rootEl.dataset.kb).toBeUndefined()
    expect(rootEl.dataset.vvPan).toBe('1')
    expect(styleMap.get('--app-top')).toBe('75px')
    expect(styleMap.get('--app-height')).toBe('769px')
    expect(scrollTo).toHaveBeenCalledWith(0, 0)

    // 3. WebKit azzera offsetTop -> torna pulito a 100lvh senza --app-top/--app-height
    vv.offsetTop = 0
    vv.height = 844
    const callsAt50 = scrollTo.mock.calls.length
    vi.advanceTimersByTime(650)
    expect(rootEl.dataset.vvPan).toBeUndefined()
    expect(styleMap.has('--app-height')).toBe(false)
    expect(styleMap.has('--app-top')).toBe(false)
    expect(scrollTo.mock.calls.length).toBeGreaterThan(callsAt50)

    cleanup()
  })
})
