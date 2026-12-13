import { describe, it, expect } from 'vitest'
import { computeIosViewportState } from '../iosVisualViewport'

describe('computeIosViewportState (iOS Safari keyboard & visualViewport)', () => {
  it('tastiera chiusa: lascia 100dvh nativo e nessuna traslazione', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 844, vvOffsetTop: 0, vvScale: 1 }),
    ).toEqual({ kbOpen: false, appHeightPx: null, appTopPx: null })
  })

  it('barra indirizzi Safari che cambia altezza (~70px senza pan) non apre stato tastiera', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 774, vvOffsetTop: 0, vvScale: 1 }),
    ).toEqual({ kbOpen: false, appHeightPx: null, appTopPx: null })
  })

  it('tastiera aperta su Safari con pan del visualViewport (offsetTop > 0): ancora #root al rettangolo visibile', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 464, vvOffsetTop: 340, vvScale: 1 }),
    ).toEqual({ kbOpen: true, appHeightPx: 464, appTopPx: 340 })
  })

  it('tastiera aperta in PWA standalone senza pan (offsetTop = 0): riduce solo altezza', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 464, vvOffsetTop: 0, vvScale: 1 }),
    ).toEqual({ kbOpen: true, appHeightPx: 464, appTopPx: 0 })
  })

  it('offsetTop negativo da rubber-band iOS viene bloccato a 0', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 464, vvOffsetTop: -18, vvScale: 1 }),
    ).toEqual({ kbOpen: true, appHeightPx: 464, appTopPx: 0 })
  })

  it('durante pinch-zoom utente (scale > 1) non interferisce con il viewport', () => {
    expect(
      computeIosViewportState({ innerHeight: 844, vvHeight: 420, vvOffsetTop: 200, vvScale: 1.5 }),
    ).toEqual({ kbOpen: false, appHeightPx: null, appTopPx: null })
  })
})
