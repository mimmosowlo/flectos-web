// Copia testo negli appunti in modo robusto e cross-browser.
//
// `navigator.clipboard.writeText` NON è universale: richiede un secure context
// (HTTPS/localhost) ed è assente o bloccato in vari contesti — Safari datati,
// browser in-app/WebView (Instagram, Telegram, ecc.), o quando il documento ha
// perso il focus (tipico su Firefox). In quei casi la copia fallisce
// silenziosamente e l'utente non vede nulla copiato. Qui proviamo la Clipboard
// API e, se non c'è o rifiuta, ricadiamo su un <textarea> temporaneo +
// document.execCommand('copy'), che funziona anche dove l'API non è disponibile.
//
// Ritorna true SOLO se la copia è andata a buon fine → il chiamante mostra il
// feedback "copiato" solo quando è vero.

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
