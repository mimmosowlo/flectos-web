import { describe, expect, it } from 'vitest'
import {
  computeHeightDeltaCorrection,
  computeSliceRange,
  shouldPinBottomAfterResize,
} from '../VirtualHistory'

describe('computeSliceRange', () => {
  const buildLayout = (count: number, height = 90) => {
    const offsets: number[] = []
    const itemHeights: number[] = []
    let total = 0
    for (let i = 0; i < count; i++) {
      offsets.push(total)
      itemHeights.push(height)
      total += height
    }
    return { offsets, itemHeights, total }
  }

  it('restituisce slice vuoto per lista vuota', () => {
    expect(computeSliceRange([], [], 0, 0, 700)).toEqual({ start: 0, end: 0 })
  })

  it('calcola la finestra centrale con overscan', () => {
    const { offsets, itemHeights, total } = buildLayout(100, 100)
    // viewTop = 5000, viewportHeight = 600, overscan = 200 -> [4800, 5800]
    expect(computeSliceRange(offsets, itemHeights, total, 5000, 600, 200)).toEqual({
      start: 47,
      end: 58,
    })
  })

  it('esegue clamp di viewportTop oltre total (overscroll iOS o bolle alte) senza svuotare la slice', () => {
    const { offsets, itemHeights, total } = buildLayout(100, 90)
    const slice = computeSliceRange(offsets, itemHeights, total, total + 1500, 700, 600)
    expect(slice.start).toBeLessThan(slice.end)
    expect(slice.end).toBe(100)
    expect(slice.start).toBeLessThan(100)
  })

  it('monta tutta la conversazione quando è più bassa del viewport', () => {
    const { offsets, itemHeights, total } = buildLayout(5, 60)
    expect(computeSliceRange(offsets, itemHeights, total, 0, 700, 600)).toEqual({
      start: 0,
      end: 5,
    })
  })
})

describe('computeHeightDeltaCorrection', () => {
  it('non corregge mai alla prima misurazione se il nodo non arriva dal top spacer', () => {
    // Tipico caso di landing in fondo o scroll verso il basso: bolla stimata 90px,
    // misurata 56px sopra il bordo superiore -> non deve strattonare scrollTop in su.
    expect(
      computeHeightDeltaCorrection({
        measured: 56,
        hadMeasured: false,
        previousHeight: 90,
        cameFromTopSpacer: false,
        elementBottom: 40,
        scrollTopEdge: 100,
      }),
    ).toBe(0)
  })

  it('corregge il delta quando si scorre verso l\'alto e il nodo arriva dal top spacer', () => {
    expect(
      computeHeightDeltaCorrection({
        measured: 56,
        hadMeasured: false,
        previousHeight: 90,
        cameFromTopSpacer: true,
        elementBottom: 40,
        scrollTopEdge: 100,
      }),
    ).toBe(-34)
  })

  it('corregge il delta quando una bolla già misurata sopra la vista cambia altezza (es. immagine caricata)', () => {
    expect(
      computeHeightDeltaCorrection({
        measured: 240,
        hadMeasured: true,
        previousHeight: 90,
        cameFromTopSpacer: false,
        elementBottom: 150,
        scrollTopEdge: 100,
      }),
    ).toBe(150)
  })

  it('non corregge elementi dentro o sotto il viewport', () => {
    expect(
      computeHeightDeltaCorrection({
        measured: 200,
        hadMeasured: true,
        previousHeight: 90,
        cameFromTopSpacer: false,
        elementBottom: 300,
        scrollTopEdge: 100,
      }),
    ).toBe(0)
  })

  it('ignora misurazioni <= 0 (contenitore nascosto)', () => {
    expect(
      computeHeightDeltaCorrection({
        measured: 0,
        hadMeasured: true,
        previousHeight: 90,
        cameFromTopSpacer: true,
        elementBottom: 20,
        scrollTopEdge: 100,
      }),
    ).toBe(0)
  })
})

describe('shouldPinBottomAfterResize', () => {
  it('restituisce false se c\'è un target esplicito (ricerca, pin, non-letti)', () => {
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: true,
        pendingBottomPin: true,
        followBottom: true,
        keepBottomOnResize: true,
        fromBottomAfter: 0,
        totalDelta: 0,
      }),
    ).toBe(false)
  })

  it('restituisce true con pendingBottomPin o followBottom attivi', () => {
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: false,
        pendingBottomPin: true,
        followBottom: false,
        keepBottomOnResize: false,
        fromBottomAfter: 400,
        totalDelta: 0,
      }),
    ).toBe(true)
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: false,
        pendingBottomPin: false,
        followBottom: true,
        keepBottomOnResize: false,
        fromBottomAfter: 400,
        totalDelta: 0,
      }),
    ).toBe(true)
  })

  it('mantiene l\'ancoraggio al fondo se keepBottomOnResize è attivo e il delta spinge in basso o restringe', () => {
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: false,
        pendingBottomPin: false,
        followBottom: false,
        keepBottomOnResize: true,
        fromBottomAfter: 200,
        totalDelta: 200,
      }),
    ).toBe(true)
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: false,
        pendingBottomPin: false,
        followBottom: false,
        keepBottomOnResize: true,
        fromBottomAfter: 0,
        totalDelta: -100,
      }),
    ).toBe(true)
  })

  it('restituisce false se l\'utente sta leggendo molto più in alto', () => {
    expect(
      shouldPinBottomAfterResize({
        explicitTarget: false,
        pendingBottomPin: false,
        followBottom: false,
        keepBottomOnResize: true,
        fromBottomAfter: 500,
        totalDelta: 200,
      }),
    ).toBe(false)
  })
})
