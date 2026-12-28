// DEVE restare il primo import: ridefinisce console.debug/log a noop in PROD
// prima che qualunque altro modulo venga valutato. Vedi src/lib/silenceConsole.ts.
import './lib/silenceConsole'
// Subito dopo: registra la default Trusted Types policy PRIMA che qualsiasi
// modulo crei un worker o registri il service worker (sink TrustedScriptURL).
import './lib/trustedTypes'
// E subito dopo ancora lo store della lingua. L'import è per il suo EFFETTO, non
// per i suoi export: assegna `<html lang>` dalla lingua rilevata ed è l'unico
// punto che lo fa. Importarlo pigramente — succedeva, perché il primo modulo che
// lo tirava dentro era ChatLayout, lazy — lasciava landing e login con il
// `lang="it"` scritto in index.html: uno screen reader leggeva l'inglese con la
// pronuncia italiana, e la lingua salvata non veniva applicata.
//
// Va dopo silenceConsole (che silenzia i log in PROD) e dopo trustedTypes, e
// PRIMA di React: `lang` corretto prima del primo paint evita che lo screen
// reader annunci la lingua sbagliata e poi la corregga.
import './store/localeStore'
import { t } from './i18n'
// L'elenco dei percorsi sta in un file suo perche' un test possa confrontarlo
// con `public/_redirects`: erano due elenchi scritti a mano, e hanno finito per divergere.
import { combacia } from './lib/routing/percorsiHash'
import { installIosVisualViewportSync } from './lib/ui/iosVisualViewport'
import { isBrowserInjectedGlobalError } from './lib/ui/browserInjectedError'
import { showNonFatalToast } from './lib/ui/nonFatalToast'

import React from 'react'
import ReactDOM from 'react-dom/client'
// HashRouter (non BrowserRouter): le rotte vivono dopo il '#', che NON viene mai inviato
// al server → nessun host può dare 404 su deep-link/refresh (/login, /group/join). Scelto
// dopo che il fallback SPA `_redirects` di Cloudflare è risultato non applicato.
import { HashRouter } from 'react-router'
import App from './App'
import './index.css'

// Sessione 26: registrazione Service Worker PWA
// Il modulo virtual:pwa-register è generato da vite-plugin-pwa al build
import { registerSW } from 'virtual:pwa-register'
import { useSWUpdateStore } from './store/swUpdateStore'
import { isDesktop } from './lib/desktop/bridge'

// registerType 'prompt' (#15): onNeedRefresh scatta quando un nuovo SW è in
// waiting. Non ricarichiamo da soli: notifichiamo lo store, il banner React
// mostra l'avviso e al click chiama updateSW(true) → SKIP_WAITING → reload.
// On Electron desktop (app:// protocol) the PWA service worker is skipped.
if (!isDesktop()) {
  const updateSW = registerSW({
    onNeedRefresh() {
      useSWUpdateStore.getState().notifyNeedRefresh(() => updateSW(true))
    },
    onOfflineReady() {
      console.log('[PWA] App pronta per uso offline')
    },
  })
}

// Fix Android Chrome: interactive-widget=resizes-content ridimensiona il layout
// quando la tastiera compare, invece di fare overflow sotto l'input.
// Combinato con 100dvh in index.css e ChatLayout risolve il layout rotto su Android.
//
// SOLO Android: interactive-widget è una feature di Chrome Android, ignorata da
// iOS. Su iOS riscrivere il meta viewport via JS dopo il load può innescare un
// ricalcolo di zoom (pagina che si apre "zoomata", non a schermo intero), quindi
// lì lasciamo intatto il viewport statico dell'index.html.
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) // iPadOS si maschera da Mac
const viewportMeta = document.querySelector('meta[name="viewport"]')
if (viewportMeta && !isIOS) {
  viewportMeta.setAttribute(
    'content',
    'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
  )
}

// W-UX-5: su iOS Safari/PWA `interactive-widget=resizes-content` è ignorato e
// `100dvh` non si riduce quando si apre la tastiera virtuale, mentre Safari
// sposta il visualViewport con `offsetTop > 0`. Ancoriamo `#root` al rettangolo
// esatto del visualViewport (`--app-top`, `--app-height`, `data-kb`).
if (isIOS && window.visualViewport) {
  installIosVisualViewportSync(window, document)
}

// Anti-FOUC: applica il tema prima del render per evitare flash of unstyled content.
// Se l'utente ha scelto a mano (isManual) si usa il tema salvato; altrimenti si
// segue il tema di sistema (prefers-color-scheme). matchMedia è locale: nessuna rete.
const persistedTheme = JSON.parse(localStorage.getItem('nostr-theme') || '{}')?.state
const themeIsManual = persistedTheme?.isManual === true
const prefersDark =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-color-scheme: dark)').matches
const effectiveDark = themeIsManual ? persistedTheme?.theme === 'dark' : prefersDark
if (effectiveDark) {
  document.documentElement.classList.add('dark')
}

function renderErrorScreen(title: string, detail: string): void {
  // textContent al posto di innerHTML, nessun rischio di XSS da messaggi
  // di errore che contengono accidentalmente markup HTML.
  const dark = document.documentElement.classList.contains('dark')
  document.body.replaceChildren()
  const wrapper = document.createElement('div')
  wrapper.style.cssText =
    `padding:32px;font-family:monospace;height:100%;overflow-y:auto;box-sizing:border-box;` +
    `color:${dark ? '#f87171' : '#b91c1c'};background:${dark ? '#0a0a0a' : '#ffffff'};`
  const h2 = document.createElement('h2')
  h2.textContent = title
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = t('app.fatal.reload')
  btn.style.cssText =
    `margin:12px 0 16px;padding:8px 16px;border-radius:8px;cursor:pointer;font-family:sans-serif;font-weight:600;` +
    `border:1px solid ${dark ? '#3f3f46' : '#d4d4d8'};color:${dark ? '#f4f4f5' : '#18181b'};background:${dark ? '#18181b' : '#f4f4f5'};`
  btn.addEventListener('click', () => window.location.reload())
  const pre = document.createElement('pre')
  pre.style.cssText = 'white-space:pre-wrap;word-break:break-word'
  pre.textContent = detail
  wrapper.append(h2, btn, pre)
  document.body.appendChild(wrapper)
}

// Recupero da "SyntaxError: Unexpected EOF" su un chunk JS. Due cause possibili,
// entrambe gestite qui dalla PAGINA (l'entry chunk gira sempre, sta eseguendo
// questo handler, quindi può ripararsi anche se un chunk SUCCESSIVO è rotto):
//
//  1) Chunk TRONCATO in transito (stream Brotli/HTTP-2 interrotto su rete
//     mobile): transitorio, un reload ri-scarica il chunk integro.
//  2) PWA con Service Worker VECCHIO ancora in controllo al rilancio: serve una
//     voce di Cache Storage avvelenata (URL di asset → corpo HTML, dall'era
//     pre-fix) tramite caches.match() PRIMA della rete, oppure fa routing
//     sbagliato servendo index.html per /assets/*. Il nuovo SW (con guard+purga)
//     si attiva troppo tardi. Qui bonifichiamo dalla pagina.
//
// Strategia a 2 stadi, max 2 tentativi in una finestra di 30s, poi mostriamo la
// schermata (niente loop infinito):
//   • 1° EOF → purga chirurgica delle voci /assets/* con content-type HTML, reload.
//   • 2° EOF → deregistra i SW e svuota TUTTE le cache (uccide un SW mal-instradato), reload.
const RECOVER_KEY = 'flectos-chunk-recover'
const RECOVER_TS = 'flectos-chunk-recover-ts'

async function purgePoisonedCacheEntries(): Promise<void> {
  if (!('caches' in window)) return
  const names = await caches.keys()
  for (const name of names) {
    const cache = await caches.open(name)
    for (const req of await cache.keys()) {
      if (!/\/assets\/.*\.(js|css|mjs)$/.test(new URL(req.url).pathname)) continue
      const res = await cache.match(req)
      if ((res?.headers.get('content-type') ?? '').includes('text/html')) await cache.delete(req)
    }
  }
}

async function nukeServiceWorkersAndCaches(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map(r => r.unregister().catch(() => {})))
    }
    if ('caches' in window) {
      const names = await caches.keys()
      await Promise.all(names.map(n => caches.delete(n)))
    }
  } catch { /* best-effort */ }
}

// Avvia il recupero. Ritorna true se sta gestendo l'errore (→ NON mostrare la
// schermata); false se il budget di tentativi è esaurito (→ mostra la schermata).
function tryRecoverFromChunkError(): boolean {
  const now = Date.now()
  const lastTs = Number(sessionStorage.getItem(RECOVER_TS) || 0)
  let attempt = Number(sessionStorage.getItem(RECOVER_KEY) || 0)
  if (now - lastTs > 30_000) attempt = 0 // finestra scaduta → ricomincia da capo
  if (attempt >= 2) return false
  sessionStorage.setItem(RECOVER_KEY, String(attempt + 1))
  sessionStorage.setItem(RECOVER_TS, String(now))
  const repair = attempt === 0 ? purgePoisonedCacheEntries() : nukeServiceWorkersAndCaches()
  repair.catch(() => {}).finally(() => location.reload())
  return true
}

window.addEventListener('error', (e) => {
  // Errori provenienti da script iniettati dal browser/estensioni (es. Brave/Firefox
  // iOS `window.__firefox__.reader`, Chrome iOS `__gCrWeb`, estensioni, "Script error.",
  // `ResizeObserver loop`): non appartengono a Flectos e non devono mai sostituire
  // l'app viva con la schermata rossa d'errore.
  if (
    isBrowserInjectedGlobalError({
      message: e.message || '',
      filename: e.filename || '',
      lineno: e.lineno || 0,
      stack: String(e.error?.stack ?? ''),
      hasErrorObject: Boolean(e.error),
      isSyntaxError: e.error instanceof SyntaxError,
      origin: location.origin,
    })
  ) {
    console.debug('[global error] ignorato errore iniettato dal browser/estensione:', e.message)
    return
  }

  // Safari/WebKit riporta filename=document.URL per errori in module script.
  // In quel caso il filename è fuorviante: mostriamo un avviso e usiamo lo stack.
  const isSafariDocUrlBug = e.filename === location.href || e.filename === location.origin + '/'

  // Parse-error di un bundle (chunk troncato): SyntaxError o messaggio "EOF",
  // oppure la firma Safari (filename=documento, nessun error object). Prima di
  // mostrare la schermata morta proviamo a riprenderci con un reload una-tantum.
  const looksLikeTruncatedChunk =
    e.error instanceof SyntaxError ||
    /unexpected eof|unexpected end of (script|input|file)/i.test(e.message || '') ||
    (isSafariDocUrlBug && !e.error)
  if (looksLikeTruncatedChunk && tryRecoverFromChunkError()) return

  const where = isSafariDocUrlBug
    ? `${t('app.fatal.safariDocUrl')}\n${e.filename} : ${e.lineno}:${e.colno}`
    : `${e.filename} : ${e.lineno}:${e.colno}`
  renderErrorScreen(
    t('app.fatal.globalError'),
    `${e.message}\n${where}\n${e.error?.stack ?? ''}\n\nUA: ${navigator.userAgent}`
  )
})

window.addEventListener('unhandledrejection', (e) => {
  const reason: unknown = e.reason
  const message = reason instanceof Error ? reason.message : String(reason)

  // Rejection benigne in un'app con tanto async (fetch annullati allo smontaggio,
  // navigazioni interrotte): non sono fatali, non mostriamo la schermata.
  const name = (reason as { name?: string })?.name
  if (name === 'AbortError' || /aborted|the operation was aborted/i.test(message)) {
    console.debug('[unhandledrejection] ignorata rejection benigna:', message)
    return
  }

  // Errori di AUTH NIP-42 di un relay (kind:22242): il relay chiede l'AUTH e la
  // firma fallisce/scade, oppure una vecchia nostr-tools la propaga come rejection
  // non gestita (es. "relay needs serviceUrl to be configured before AUTH can work").
  // NON sono fatali: quel singolo relay non serve, ma l'app continua con gli altri
  // relay e con il reader dedicato dell'inbox. Non sequestriamo l'app: logghiamo.
  const stack = String((reason as { stack?: string })?.stack ?? '')
  const isRelayAuthNoise =
    /serviceUrl|before AUTH can work|no challenge was received|can't perform auth|auth timed out|auth-required|firma AUTH/i.test(message) ||
    /_onmessage|abstract-relay|vendor-nostr/i.test(stack)
  if (isRelayAuthNoise) {
    // preventDefault: gestita qui, il browser non la segnala come non gestita.
    e.preventDefault()
    console.warn('[unhandledrejection] ignorato errore AUTH relay (non fatale):', message)
    return
  }

  // Chunk troncato/avvelenato anche via dynamic import() → recupero invece di morire.
  if ((reason instanceof SyntaxError || /unexpected eof|unexpected end of (script|input|file)/i.test(message)) &&
      tryRecoverFromChunkError()) {
    return
  }

  e.preventDefault()
  console.error('[unhandledrejection]', reason)
  showNonFatalToast(t('app.fatal.unhandledRejection'), message, t('ui.modal.close'))
})

// Vite preload errors (chunk lazy-load fallito): tipicamente accade quando un
// deploy esce mentre la pagina è aperta, l'HTML in memoria punta a chunk con
// hash ormai morti (il server risponde 404 grazie a public/_redirects, non più
// 200+HTML → niente "SyntaxError: Unexpected EOF"). Preveniamo il throw globale
// e ricarichiamo UNA volta: la navigation rivalida l'index.html (Cache-Control:
// must-revalidate) e prende gli hash aggiornati. La guardia temporale evita
// loop di reload se dopo il refresh il chunk continua a mancare.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  // Stesso recupero a stadi del parse-error (purga cache avvelenata → reload).
  tryRecoverFromChunkError()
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
      const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      return (
        <div
          style={{
            padding: 32,
            fontFamily: 'monospace',
            height: '100%',
            overflowY: 'auto',
            boxSizing: 'border-box',
            color: dark ? '#f87171' : '#b91c1c',
            background: dark ? '#0a0a0a' : '#ffffff',
          }}
        >
          <h2>{t('app.fatal.reactError')}</h2>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              margin: '12px 0 16px',
              padding: '8px 16px',
              borderRadius: 8,
              cursor: 'pointer',
              fontFamily: 'sans-serif',
              fontWeight: 600,
              border: `1px solid ${dark ? '#3f3f46' : '#d4d4d8'}`,
              color: dark ? '#f4f4f5' : '#18181b',
              background: dark ? '#18181b' : '#f4f4f5',
            }}
          >
            {t('app.fatal.reload')}
          </button>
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

// Un link in forma di PATH (`/privacy`) invece che di HASH (`/#/privacy`)
// arrivava fin qui e non falliva: `_redirects` serve index.html con 200, e
// HashRouter, che guarda solo `location.hash`, trovandolo vuoto rendeva la
// home. Risultato: `https://flectos.com/privacy` rispondeva 200 e mostrava la
// chat, non l'informativa. Un regolatore, una scheda di uno store o una mail
// che usa la forma con path finisce sulla schermata sbagliata mentre tutto
// sembra funzionare, e nessun controllo automatico se ne accorge.
//
// Qui la URL viene riscritta nella forma con hash prima del render, così è
// HashRouter a instradare. `replace` e non `assign`: il back del browser non
// deve rimbalzare fra le due forme.
//
// IN PRODUZIONE questo codice non scatta quasi mai, e va saputo: il redirect lo
// fa prima `functions/_middleware.ts`, perché su Cloudflare Pages il percorso
// spariva PRIMA del primo render — `_redirects` riscriveva su `/index.html`, e
// Pages normalizza `/index.html` in `/` con un 308. Qui resta la rete per gli
// ambienti dove il middleware non gira: `vite dev`, `vite preview`, e qualunque
// host statico che serva `index.html` con 200 senza normalizzare.
if (!window.location.hash) {
  const percorso = window.location.pathname
  if (combacia(percorso)) {
    window.location.replace(`${window.location.origin}/#${percorso}${window.location.search}`)
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <HashRouter>
        <App />
      </HashRouter>
    </ErrorBoundary>
  </React.StrictMode>
)
