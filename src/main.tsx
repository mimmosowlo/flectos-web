// DEVE restare il primo import: ridefinisce console.debug/log a noop in PROD
// prima che qualunque altro modulo venga valutato. Vedi src/lib/silenceConsole.ts.
import './lib/silenceConsole'

import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'

// Sessione 26: registrazione Service Worker PWA
// Il modulo virtual:pwa-register è generato da vite-plugin-pwa al build
import { registerSW } from 'virtual:pwa-register'

registerSW({
  onNeedRefresh() {
    // autoUpdate installa silenziosamente la nuova versione
    console.log('[PWA] Nuova versione disponibile, aggiornamento automatico')
  },
  onOfflineReady() {
    console.log('[PWA] App pronta per uso offline')
  },
})

// Fix Android Chrome: interactive-widget=resizes-content ridimensiona il layout
// quando la tastiera compare, invece di fare overflow sotto l'input.
// Combinato con 100dvh in index.css e ChatLayout risolve il layout rotto su Android.
const viewportMeta = document.querySelector('meta[name="viewport"]')
if (viewportMeta) {
  viewportMeta.setAttribute(
    'content',
    'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
  )
}

// Anti-FOUC: applica tema salvato prima del render per evitare flash of unstyled content
const savedTheme = JSON.parse(localStorage.getItem('nostr-theme') || '{}')?.state?.theme
if (savedTheme === 'dark') {
  document.documentElement.classList.add('dark')
}

function renderErrorScreen(title: string, detail: string): void {
  // textContent al posto di innerHTML — nessun rischio di XSS da messaggi
  // di errore che contengono accidentalmente markup HTML.
  document.body.replaceChildren()
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'padding:32px;font-family:monospace;color:red;background:white;min-height:100vh'
  const h2 = document.createElement('h2')
  h2.textContent = title
  const pre = document.createElement('pre')
  pre.style.cssText = 'white-space:pre-wrap;word-break:break-word'
  pre.textContent = detail
  wrapper.append(h2, pre)
  document.body.appendChild(wrapper)
}

window.addEventListener('error', (e) => {
  // Safari/WebKit riporta filename=document.URL per errori in module script.
  // In quel caso il filename è fuorviante: mostriamo un avviso e usiamo lo stack.
  const isSafariDocUrlBug = e.filename === location.href || e.filename === location.origin + '/'
  const where = isSafariDocUrlBug
    ? `(Safari riporta URL documento — la fonte reale potrebbe essere un bundle JS)\n${e.filename} : ${e.lineno}:${e.colno}`
    : `${e.filename} : ${e.lineno}:${e.colno}`
  renderErrorScreen(
    'Errore globale',
    `${e.message}\n${where}\n${e.error?.stack ?? ''}\n\nUA: ${navigator.userAgent}`
  )
})

window.addEventListener('unhandledrejection', (e) => {
  renderErrorScreen(
    'Promise non gestita',
    `${String(e.reason)}\n${e.reason?.stack ?? ''}\n\nUA: ${navigator.userAgent}`
  )
})

// Vite preload errors (chunk lazy-load fallito): tipicamente accade quando un
// deploy esce mentre la pagina è aperta — l'HTML in memoria punta a chunk con
// hash ormai morti (il server risponde 404 grazie a public/_redirects, non più
// 200+HTML → niente "SyntaxError: Unexpected EOF"). Preveniamo il throw globale
// e ricarichiamo UNA volta: la navigation rivalida l'index.html (Cache-Control:
// must-revalidate) e prende gli hash aggiornati. La guardia temporale evita
// loop di reload se dopo il refresh il chunk continua a mancare.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  const RELOAD_GUARD = 'flectos-chunk-reload'
  const last = Number(sessionStorage.getItem(RELOAD_GUARD) || 0)
  // Se abbiamo già ricaricato negli ultimi 10s, il problema non è HTML stantio:
  // non insistiamo (evitiamo il loop), il chunk resta semplicemente non renderizzato.
  if (Date.now() - last < 10_000) return
  sessionStorage.setItem(RELOAD_GUARD, String(Date.now()))
  location.reload()
})

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, fontFamily: 'monospace', color: 'red', background: 'white' }}>
          <h2>Errore React</h2>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
        </div>
      )
    }
    return this.props.children
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
)
