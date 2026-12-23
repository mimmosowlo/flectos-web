// La chat si apriva "a meta'" sulle conversazioni lunghe, soprattutto su
// iPhone: ogni evento scroll, anche quelli generati dal codice (atterraggio,
// correzioni delle altezze della lista virtuale, immagini caricate), contava
// come lettura dello storico. La chat smetteva di seguire gli ultimi messaggi e
// ricentrava la pagina sul messaggio a meta'.

import { describe, expect, it } from 'vitest'
import { createScrollIntent, scrollDecision, USER_SCROLL_WINDOW_MS } from '../useUserScrollIntent'

function clock(start = 1000) {
  let t = start
  return { now: () => t, advance: (ms: number) => { t += ms } }
}

const base = { scrollTop: 5000, fromBottom: 3000, bottomThreshold: 80, edge: 400, loading: false, hasOlder: true, hasNewer: false }

describe('createScrollIntent', () => {
  it('senza gesti nessuno scroll e\' dell\'utente', () => {
    const c = clock()
    const intent = createScrollIntent(new EventTarget(), c.now)
    expect(intent.isUser()).toBe(false)
  })

  it('tocco, rotella, tastiera e barra di scorrimento contano come gesto', () => {
    for (const type of ['touchstart', 'touchmove', 'wheel', 'pointerdown']) {
      const c = clock(); const el = new EventTarget()
      const intent = createScrollIntent(el, c.now)
      el.dispatchEvent(new Event(type))
      expect(intent.isUser(), type).toBe(true)
    }
    const c = clock(); const el = new EventTarget()
    const intent = createScrollIntent(el, c.now)
    el.dispatchEvent(Object.assign(new Event('keydown'), { key: 'a' }))
    expect(intent.isUser()).toBe(false)
    el.dispatchEvent(Object.assign(new Event('keydown'), { key: 'PageUp' }))
    expect(intent.isUser()).toBe(true)
  })

  it('l\'inerzia di iOS dopo il dito alzato resta dell\'utente, poi scade', () => {
    const c = clock(); const el = new EventTarget()
    const intent = createScrollIntent(el, c.now)
    el.dispatchEvent(new Event('touchstart'))
    c.advance(5000)
    expect(intent.isUser()).toBe(true) // dito ancora appoggiato
    el.dispatchEvent(new Event('touchend'))
    c.advance(USER_SCROLL_WINDOW_MS - 1)
    expect(intent.isUser()).toBe(true)
    c.advance(2)
    expect(intent.isUser()).toBe(false)
  })

  it('clear azzera subito la finestra d\'inerzia (es. tap sul composer dopo uno scroll)', () => {
    const c = clock(); const el = new EventTarget()
    const intent = createScrollIntent(el, c.now)
    el.dispatchEvent(new Event('touchstart'))
    el.dispatchEvent(new Event('touchend'))
    expect(intent.isUser()).toBe(true)
    intent.clear()
    expect(intent.isUser()).toBe(false)
  })

  it('dispose toglie gli ascoltatori', () => {
    const c = clock(); const el = new EventTarget()
    const intent = createScrollIntent(el, c.now)
    intent.dispose()
    el.dispatchEvent(new Event('wheel'))
    expect(intent.isUser()).toBe(false)
  })
})

describe('scrollDecision', () => {
  it('il guasto: uno scroll automatico lontano dal fondo NON smette di seguire', () => {
    // Prima: following = atBottom per ogni scroll, quindi false qui.
    const d = scrollDecision({ ...base, user: false })
    expect(d.following).toBeUndefined()
    expect(d.extend).toBeUndefined()
  })

  it('l\'utente che scorre in su smette di seguire', () => {
    expect(scrollDecision({ ...base, user: true }).following).toBe(false)
  })

  it('tornare in fondo riprende a seguire, anche senza gesto', () => {
    const d = scrollDecision({ ...base, user: false, fromBottom: 10 })
    expect(d).toMatchObject({ atBottom: true, following: true })
  })

  it('vicino all\'inizio carica i precedenti, vicino alla fine i successivi', () => {
    expect(scrollDecision({ ...base, user: true, scrollTop: 100 }).extend).toBe('older')
    expect(scrollDecision({ ...base, user: true, fromBottom: 200, hasNewer: true }).extend).toBe('newer')
  })

  it('niente caricamento senza gesto, durante un caricamento o senza altro da caricare', () => {
    expect(scrollDecision({ ...base, user: false, scrollTop: 100 }).extend).toBeUndefined()
    expect(scrollDecision({ ...base, user: true, scrollTop: 100, loading: true }).extend).toBeUndefined()
    expect(scrollDecision({ ...base, user: true, scrollTop: 100, hasOlder: false }).extend).toBeUndefined()
  })
})
