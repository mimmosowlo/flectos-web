// Rileva errori lanciati da script iniettati dal browser o da estensioni
// (Brave iOS / Firefox iOS `window.__firefox__.reader`, Chrome iOS `__gCrWeb`,
// estensioni Safari/Chrome, `ResizeObserver loop`), che NON appartengono a
// Flectos e non devono mai sostituire l'app con la schermata di errore fatale.

export interface GlobalErrorInfo {
  message: string
  filename: string
  lineno: number
  stack: string
  hasErrorObject: boolean
  isSyntaxError: boolean
  origin: string
}

const EXTENSION_URL_RE =
  /(?:chrome-extension|moz-extension|safari-extension|safari-web-extension|webkit-masked-url|user-script):/i

const BROWSER_INJECTED_MSG_RE =
  /__firefox__|__gCrWeb|__brave__|webkit\.messageHandlers|ResizeObserver loop/i

/**
 * True se l'errore globale proviene da codice iniettato dal browser/estensioni
 * (o da un warning benigno di layout) e va ignorato invece di distruggere il DOM.
 */
export function isBrowserInjectedGlobalError(info: GlobalErrorInfo): boolean {
  const msg = info.message || ''
  const file = info.filename || ''
  const stack = info.stack || ''

  // 1. Errore cross-origin mascherato dal browser ("Script error.").
  if (!file && !info.hasErrorObject && /^Script error\.?$/.test(msg)) {
    return true
  }

  // 2. Origine chiaramente di estensione / user-script del browser.
  if (EXTENSION_URL_RE.test(file) || EXTENSION_URL_RE.test(stack)) {
    return true
  }

  // 3. Globali noti iniettati da Brave iOS, Firefox iOS, Chrome iOS, WebKit o ResizeObserver.
  if (BROWSER_INJECTED_MSG_RE.test(msg) || BROWSER_INJECTED_MSG_RE.test(stack)) {
    return true
  }

  // 4. WKUserScript iniettato nel main world su iOS (es. Brave/Firefox iOS):
  //    con CSP `script-src 'self'` Flectos non esegue mai script inline a riga 1
  //    del documento; se lo stack contiene solo `global code@<origin>/:1:...`
  //    senza alcun frame `/assets/` e non è un SyntaxError da chunk troncato,
  //    l'eccezione arriva dal browser ospite.
  if (!info.isSyntaxError && info.lineno === 1 && stack && !stack.includes('/assets/')) {
    const lines = stack
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (
      lines.length === 1 &&
      lines[0].startsWith(`global code@${info.origin}/`)
    ) {
      return true
    }
  }

  return false
}
