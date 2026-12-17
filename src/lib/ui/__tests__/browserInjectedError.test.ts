import { describe, it, expect } from 'vitest'
import { isBrowserInjectedGlobalError } from '../browserInjectedError'

describe('isBrowserInjectedGlobalError', () => {
  it('ignora il crash di Brave/Firefox iOS su window.__firefox__.reader', () => {
    expect(
      isBrowserInjectedGlobalError({
        message: "TypeError: undefined is not an object (evaluating 'window.__firefox__.reader')",
        filename: 'https://flectos.com/#/',
        lineno: 1,
        stack: 'global code@https://flectos.com/:1:19',
        hasErrorObject: true,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(true)
  })

  it('ignora script iniettati da Chrome iOS (__gCrWeb) ed estensioni', () => {
    expect(
      isBrowserInjectedGlobalError({
        message: "ReferenceError: Can't find variable: __gCrWeb",
        filename: 'https://flectos.com/',
        lineno: 1,
        stack: 'global code@https://flectos.com/:1:1',
        hasErrorObject: true,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(true)

    expect(
      isBrowserInjectedGlobalError({
        message: 'TypeError: x is null',
        filename: 'safari-web-extension://abc/content.js',
        lineno: 12,
        stack: 'at safari-web-extension://abc/content.js:12:4',
        hasErrorObject: true,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(true)
  })

  it('ignora ResizeObserver loop e Script error cross-origin', () => {
    expect(
      isBrowserInjectedGlobalError({
        message: 'ResizeObserver loop completed with undelivered notifications.',
        filename: '',
        lineno: 0,
        stack: '',
        hasErrorObject: false,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(true)

    expect(
      isBrowserInjectedGlobalError({
        message: 'Script error.',
        filename: '',
        lineno: 0,
        stack: '',
        hasErrorObject: false,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(true)
  })

  it('NON ignora errori reali dei bundle Flectos né SyntaxError da chunk troncato', () => {
    expect(
      isBrowserInjectedGlobalError({
        message: 'TypeError: Cannot read properties of undefined',
        filename: 'https://flectos.com/assets/ChatLayout-abc.js',
        lineno: 1,
        stack: 'render@https://flectos.com/assets/ChatLayout-abc.js:1:420',
        hasErrorObject: true,
        isSyntaxError: false,
        origin: 'https://flectos.com',
      }),
    ).toBe(false)

    expect(
      isBrowserInjectedGlobalError({
        message: 'SyntaxError: Unexpected EOF',
        filename: 'https://flectos.com/',
        lineno: 1,
        stack: 'global code@https://flectos.com/:1:1',
        hasErrorObject: true,
        isSyntaxError: true,
        origin: 'https://flectos.com',
      }),
    ).toBe(false)
  })
})
