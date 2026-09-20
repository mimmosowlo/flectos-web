import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Locale } from '../i18n/locales'
import { browserLanguages, detectLocale } from '../i18n/detect'
import { PUBLIC_PATH_LOCALE } from '../i18n/publicPath'

interface LocaleStore {
  locale: Locale
  /**
   * true = l'utente ha scelto la lingua a mano → il rilevamento dal browser
   * non si riapplica più, nemmeno se la lingua del browser cambia.
   *
   * Stessa distinzione di `isManual` in themeStore, e per la stessa ragione:
   * una preferenza esplicita dell'utente batte il rilevamento automatico, in
   * modo permanente.
   */
  isManual: boolean
  /**
   * L'avviso «questa pagina è disponibile anche in <lingua>» è stato chiuso.
   *
   * Persistito, non di sessione: un avviso che ritorna a ogni visita è un
   * avviso che si impara a ignorare, e allora non serve più a niente nemmeno
   * quando sarebbe utile.
   */
  suggestionDismissed: boolean
  setLocale: (l: Locale) => void
  /** Allinea alla lingua del browser SENZA marcarla come scelta manuale. */
  syncBrowserLocale: (l: Locale) => void
  dismissSuggestion: () => void
}

// `lang` sull'elemento radice non è decorativo: decide la pronuncia e la
// sillabazione che lo screen reader usa, e la traduzione automatica dei
// browser. Sbagliarlo è un difetto di accessibilità, non un dettaglio estetico.
function applyLocale(locale: Locale) {
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

/**
 * Applica la lingua della PAGINA, che non è sempre quella dello store.
 *
 * Su `/it/` e `/en/` comanda il percorso. Senza questo, il server servirebbe
 * `lang="en"` e il client lo riscriverebbe con `it` un istante dopo — perché lo
 * store contiene la preferenza dell'utente, non la lingua di questa pagina. Il
 * difetto è invisibile a occhio (l'attributo non si vede) e si manifesta su uno
 * screen reader, che pronuncierebbe la pagina inglese con le regole italiane.
 *
 * Trovato da un controllo e2e su `/en/` con browser italiano: la pagina era
 * inglese e `lang` diceva `it`.
 */
function applyActiveLocale(locale: Locale) {
  const attiva = PUBLIC_PATH_LOCALE ?? locale
  applyLocale(attiva)
  avvisaServiceWorker(attiva)
}


/**
 * Manda la lingua al service worker, che la usa per il corpo della notifica.
 *
 * Il service worker non può leggere `localStorage` (nei worker non esiste) e non
 * può importare `src/i18n`: l'unico modo di fargli sapere la lingua è dirgliela.
 * Lui la salva in IndexedDB, perché un push lo sveglia dal nulla e una variabile
 * in memoria sarebbe vuota proprio quando serve.
 *
 * `controller` è null al primo caricamento, prima che il worker prenda il
 * controllo della pagina: per questo si prova anche `ready`. Se non c'è nessun
 * service worker registrato (sviluppo, browser che non li supporta) non succede
 * niente, e va bene così: la notifica è una funzione in più, non una dipendenza.
 */
function avvisaServiceWorker(locale: Locale) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
  const invia = (sw: ServiceWorker | null | undefined) => {
    try {
      sw?.postMessage({ tipo: 'lingua', valore: locale })
    } catch {
      /* worker non pronto: la notifica userà la lingua predefinita */
    }
  }
  invia(navigator.serviceWorker.controller)
  void navigator.serviceWorker.ready.then((r) => invia(r.active)).catch(() => {})
}

export const useLocaleStore = create<LocaleStore>()(
  persist(
    (set) => ({
      // Prima visita: si segue la lingua del browser, con l'inglese come
      // ripiego (GLOSSARIO-i18n.md §6). Chi ha un browser italiano non si
      // accorge di nulla; tutti gli altri vedono inglese.
      locale: detectLocale(browserLanguages()),
      isManual: false,
      suggestionDismissed: false,
      setLocale: (l) => {
        applyActiveLocale(l)
        // Scegliere a mano chiude anche l'avviso: la scelta è stata fatta, non
        // c'è più niente da suggerire.
        set({ locale: l, isManual: true, suggestionDismissed: true })
      },
      syncBrowserLocale: (l) => {
        applyActiveLocale(l)
        set({ locale: l }) // isManual resta invariato
      },
      dismissSuggestion: () => set({ suggestionDismissed: true }),
    }),
    { name: 'nostr-locale' },
  ),
)

// --- Aggancio alla lingua del browser --------------------------------------
// Alla prima visita (nessuna scelta manuale) la lingua segue il browser e si
// aggiorna LIVE se l'utente la cambia da lì, finché non sceglie a mano in
// Impostazioni. Il rilevamento è puramente locale: legge `navigator.languages`,
// nessuna richiesta di rete, zero impatto privacy — coerente col resto del
// progetto, che non manda nulla a un server che non sia un relay.
//
// L'applicazione a `document.documentElement` va fatta anche DOPO la
// reidratazione da localStorage: lo stato iniziale qui sopra viene sostituito
// dal valore salvato, e `applyLocale` non viene richiamato da solo. Per questo
// si applica una volta subito e poi si resta in ascolto: `subscribe` scatta
// anche sulla reidratazione.
applyActiveLocale(useLocaleStore.getState().locale)
useLocaleStore.subscribe((s) => applyActiveLocale(s.locale))

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    const { isManual, syncBrowserLocale } = useLocaleStore.getState()
    if (!isManual) syncBrowserLocale(detectLocale(browserLanguages()))
  })
}
