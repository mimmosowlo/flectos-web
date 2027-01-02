// Copia testo negli appunti in modo robusto e cross-browser.
//
// `navigator.clipboard.writeText` NON è universale: richiede un secure context
// (HTTPS/localhost) ed è assente o bloccato in vari contesti, Safari datati,
// browser in-app/WebView (Instagram, Telegram, ecc.), o quando il documento ha
// perso il focus (tipico su Firefox). In quei casi la copia fallisce
// silenziosamente e l'utente non vede nulla copiato. Qui proviamo la Clipboard
// API e, se non c'è o rifiuta, ricadiamo su un <textarea> temporaneo +
// document.execCommand('copy'), che funziona anche dove l'API non è disponibile.
//
// Ritorna true SOLO se la copia è andata a buon fine → il chiamante mostra il
// feedback "copiato" solo quando è vero.

import { getDesktopBridge } from './desktop/bridge'

let secretClearTimer: ReturnType<typeof setTimeout> | null = null
let pendingSecretToClear: string | null = null
let focusFallbackAttached = false

async function clearBrowserClipboardIfMatches(secret: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false
  if (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus()) {
    return false
  }
  try {
    if (navigator.clipboard.readText) {
      const current = await navigator.clipboard.readText()
      if (current !== secret) return true // user copied something else: do not wipe
    }
    await navigator.clipboard.writeText('')
    return true
  } catch {
    return false
  }
}

function detachFocusFallback(): void {
  if (!focusFallbackAttached || typeof window === 'undefined' || typeof document === 'undefined') return
  window.removeEventListener('focus', onReturnToClear)
  document.removeEventListener('visibilitychange', onReturnToClear)
  focusFallbackAttached = false
}

function onReturnToClear(): void {
  const secret = pendingSecretToClear
  if (!secret) {
    detachFocusFallback()
    return
  }
  void clearBrowserClipboardIfMatches(secret).then((done) => {
    if (done && pendingSecretToClear === secret) {
      pendingSecretToClear = null
      detachFocusFallback()
    }
  })
}

/**
 * Copies sensitive text (e.g. `nsec`) and schedules automatic clearing after
 * `ttlMs` (default 30s). On Electron delegates to the main process so clearing
 * works even while the window is blurred or minimized. On Web browsers falls
 * back to clearing on focus/visibilitychange if the tab is unfocused at tick.
 */
export async function copySecretText(text: string, ttlMs = 30_000): Promise<boolean> {
  const bridge = getDesktopBridge()
  if (bridge?.clipboard?.copySecret) {
    return bridge.clipboard.copySecret(text, ttlMs)
  }
  const ok = await copyText(text)
  if (!ok) return false
  if (secretClearTimer) {
    clearTimeout(secretClearTimer)
    secretClearTimer = null
  }
  detachFocusFallback()
  pendingSecretToClear = text
  secretClearTimer = setTimeout(() => {
    secretClearTimer = null
    const secret = pendingSecretToClear
    if (!secret) return
    void clearBrowserClipboardIfMatches(secret).then((done) => {
      if (done && pendingSecretToClear === secret) {
        pendingSecretToClear = null
        detachFocusFallback()
        return
      }
      if (!focusFallbackAttached && typeof window !== 'undefined' && typeof document !== 'undefined') {
        focusFallbackAttached = true
        window.addEventListener('focus', onReturnToClear)
        document.addEventListener('visibilitychange', onReturnToClear)
      }
    })
  }, ttlMs)
  return true
}

export async function copyText(text: string): Promise<boolean> {
  // 1) Clipboard API (preferita). Serve secure context; può comunque rifiutare
  //    (permesso/focus) → in caso si passa al fallback.
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // permesso negato / focus perso: prova il fallback legacy
    }
  }
  return legacyCopy(text)
}

// Fallback legacy: selezione di un <textarea> fuori schermo + execCommand('copy').
// Deprecato ma ancora supportato ovunque, e non richiede secure context.
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.top = '0'
  ta.style.left = '0'
  ta.style.width = '1px'
  ta.style.height = '1px'
  ta.style.opacity = '0'
  ta.style.pointerEvents = 'none'
  const prevFocus = document.activeElement as HTMLElement | null
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  ta.setSelectionRange(0, text.length) // iOS: select() da solo non basta
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  // Ripristina il focus precedente (evita "salti" di UI dopo il click).
  prevFocus?.focus?.()
  return ok
}
