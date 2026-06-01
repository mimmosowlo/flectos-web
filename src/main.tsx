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

window.addEventListener('error', (e) => {
  document.body.innerHTML = `
    <div style="padding:32px;font-family:monospace;color:red;background:white;min-height:100vh">
      <h2>Errore globale</h2>
      <pre style="white-space:pre-wrap;word-break:break-word">
        ${e.message}
        ${e.filename} : ${e.lineno}
        ${e.error?.stack ?? ''}
      </pre>
    </div>
  `
})

window.addEventListener('unhandledrejection', (e) => {
  document.body.innerHTML = `
    <div style="padding:32px;font-family:monospace;color:red;background:white;min-height:100vh">
      <h2>Promise non gestita</h2>
      <pre style="white-space:pre-wrap;word-break:break-word">
        ${String(e.reason)}
        ${e.reason?.stack ?? ''}
      </pre>
    </div>
  `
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
