/// <reference lib="webworker" />

import { PrecacheController } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkOnly } from 'workbox-strategies'
import { testoNotificaPush, linguaSupportata, mittenteDellaStessaOrigine, NOTIFICATION_ICON, NOTIFICATION_BADGE } from './lib/notifications/swPolicy'
import { NAVIGATION_DENYLIST, shouldHandleStatic } from './lib/sw/routing'
import {
  SHARE_TARGET_REDIRECT,
  extractShareFromFormData,
  extractShareFromSearchParams,
  isShareTargetPath,
} from './lib/share/shareTargetPolicy'
import { purgeExpiredShareRecords, savePendingShareRecord } from './lib/share/shareTargetDb'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

// Use our own PrecacheController instance (not the workbox default singleton)
// so we can register install but NOT activate, workbox's activate deletes old
// cache entries, which is the root cause of "HTML served as JS → SyntaxError"
// on iOS 18.7 PWA when new SW claims old pages still referencing old-hash URLs.
const controller = new PrecacheController()
controller.addToCacheList(self.__WB_MANIFEST)

self.addEventListener('install', event => {
  // Pre-cache assets from the new manifest, but DO NOT skipWaiting: we stay in
  // "waiting" so the page can surface an update prompt (#15) instead of forcing
  // a silent reload mid-conversation. Activation happens only when the user
  // confirms, via the SKIP_WAITING message below. The EOF cache-survival
  // mitigations (skip activate, poison purge, asset-route guard) are unchanged.
  event.waitUntil(controller.install(event))
})

// User-initiated activation: virtual:pwa-register posts {type:'SKIP_WAITING'}
// when updateSW(true) is called from the update prompt (#15). Until then the
// new SW waits and the old one keeps serving (old chunks stay cached).
self.addEventListener('message', event => {
  if (!event.data || event.data.type !== 'SKIP_WAITING') return
  // FL-27: un aggiornamento del service worker è una decisione della PAGINA, e la
  // pagina dev'essere nostra.
  const mittente = (event as ExtendableMessageEvent).source as Client | null
  if (!mittenteDellaStessaOrigine(mittente?.url, self.location.origin)) return
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  // Claim clients so controllerchange fires on the page → the reload driven by
  // updateSW(true) (user clicked "Ricarica" in the prompt, #15) completes.
  // We intentionally skip controller.activate() so old cache entries are
  // NOT deleted: when old pages (now claimed) fetch old-hash chunks before
  // the reload completes, caches.match() finds them and returns valid JS
  // instead of letting the request fall through to the server (which would
  // return index.html → SyntaxError: Unexpected EOF on iOS PWA).
  event.waitUntil((async () => {
    await self.clients.claim()
    await purgePoisonedAssetEntries()
    // La cache 'nostr-profiles' apparteneva a una regola rimossa (vedi sotto).
    // Nessuno la leggera' piu', ma sui dispositivi che hanno usato una versione
    // precedente resta li' a occupare spazio con risposte di terzi: si butta.
    await caches.delete('nostr-profiles').catch(() => {})
    await purgeExpiredShareRecords().catch(() => {})
  })())
})

// Bonifica una-tantum della Cache Storage avvelenata.
// Nell'era pre-fix il server rispondeva 200+index.html (HTML) a richieste
// /assets/*.js mancanti. Se quella risposta HTML è finita in una qualunque
// cache, caches.match() la restituisce come se fosse uno script → l'utente
// resta bloccato per sempre su "SyntaxError: Unexpected EOF", servito da cache
// senza mai toccare la rete. Qui eliminiamo SOLO le voci /assets/*.{js,css,mjs}
// il cui content-type è text/html: i chunk legittimi (application/javascript)
// vengono conservati, quindi nessuna race con la logica "vecchi chunk per
// vecchie pagine".
async function purgePoisonedAssetEntries(): Promise<void> {
  const cacheNames = await caches.keys()
  for (const name of cacheNames) {
    const cache = await caches.open(name)
    const requests = await cache.keys()
    for (const req of requests) {
      const path = new URL(req.url).pathname
      if (!/\/assets\/.*\.(js|css|mjs)$/.test(path)) continue
      const res = await cache.match(req)
      const ct = res?.headers.get('content-type') ?? ''
      if (ct.includes('text/html')) await cache.delete(req)
    }
  }
}

// /assets/**: search ALL caches first (new precache + surviving old precache),
// then network. Registered before the precache route so it runs first and
// can serve old-hash chunks that are no longer in the new manifest but are
// still present in the old precache cache storage (because we skip activate).
registerRoute(
  // `sameOrigin` non era nel match: la regola valeva anche per un
  // `https://qualunque.host/assets/x.js`, che sarebbe stato risolto da
  // `caches.match()` prima della rete. Nessuna cache contiene voci
  // cross-origin, quindi non era sfruttabile, ma una regola che copre origini
  // che non ci riguardano e' superficie che non serve a niente.
  ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
    sameOrigin && url.pathname.startsWith('/assets/'),
  async ({ request }: { request: Request }) => {
    const cached = await caches.match(request)
    // Guard anti-veleno: una voce in cache con content-type HTML è spazzatura
    // dell'era pre-fix (URL di asset che un tempo rispondeva 200+index.html).
    // Non va MAI servita come script, darebbe "SyntaxError: Unexpected EOF".
    // La ignoriamo e andiamo in rete (che ora restituisce 404 sui chunk morti).
    if (cached && !(cached.headers.get('content-type') ?? '').includes('text/html')) {
      return cached
    }
    return fetch(request)
  }
)

// Web Share Target Level 2: intercept shared files/text locally in the SW,
// persist them in dedicated IndexedDB (`flectos-share-target`), and redirect
// with 303 so nothing ever leaks to the network or stays in browser history.
async function notifyClientsIncomingShare(): Promise<void> {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const client of clients) {
    if ('postMessage' in client) {
      client.postMessage({ type: 'incoming-share' })
    }
  }
}

registerRoute(
  ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
    sameOrigin && isShareTargetPath(url.pathname),
  async ({ request }: { request: Request }) => {
    try {
      const formData = await request.formData()
      const record = extractShareFromFormData(formData)
      if (!record) {
        return Response.redirect(new URL('/', self.location.origin).toString(), 303)
      }
      await savePendingShareRecord(record)
      await notifyClientsIncomingShare().catch(() => {})
      return Response.redirect(new URL(SHARE_TARGET_REDIRECT, self.location.origin).toString(), 303)
    } catch {
      // Never fall through to the network with user-shared content.
      return Response.redirect(new URL('/', self.location.origin).toString(), 303)
    }
  },
  'POST',
)

registerRoute(
  ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
    sameOrigin && isShareTargetPath(url.pathname),
  async ({ url }: { url: URL }) => {
    try {
      const record = extractShareFromSearchParams(url.searchParams)
      if (!record) {
        return Response.redirect(new URL('/', self.location.origin).toString(), 303)
      }
      await savePendingShareRecord(record)
      await notifyClientsIncomingShare().catch(() => {})
      return Response.redirect(new URL(SHARE_TARGET_REDIRECT, self.location.origin).toString(), 303)
    } catch {
      return Response.redirect(new URL('/', self.location.origin).toString(), 303)
    }
  },
  'GET',
)

// Navigation fallback: serve /index.html for all SPA navigations.
// createHandlerBoundToURL uses our controller (not the default singleton).
// La denylist include /cdn-cgi/: login e callback di Access devono arrivare a
// Cloudflare, non essere serviti con l'HTML dell'app (vedi lib/sw/routing.ts).
const indexHandler = controller.createHandlerBoundToURL('/index.html')
registerRoute(
  new NavigationRoute(indexHandler, {
    denylist: NAVIGATION_DENYLIST,
  })
)

// Same-origin non-asset requests (icons, favicon, manifest.json, etc.):
// serve from current precache with network fallback.
registerRoute(
  ({ sameOrigin, request, url }: { sameOrigin: boolean; request: Request; url: URL }) =>
    shouldHandleStatic({ sameOrigin, mode: request.mode, pathname: url.pathname }),
  controller.strategy
)

// Nostr relay WebSockets, never cache
registerRoute(/^wss?:\/\/.*/i, new NetworkOnly(), 'GET')

// RIMOSSA: cache dei profili Nostr, `/^https:\/\/.*\/profile/`.
//
// Non ha mai intercettato nulla, i profili sono kind:0 che arrivano dai relay
// via WebSocket, non c'e' un solo GET verso un percorso `/profile` in tutto il
// progetto. Intanto pero' la regola copriva QUALSIASI origine: bastava che il
// percorso contenesse `/profile` perche' la risposta di un host di terzi
// finisse in una cache del nostro service worker per 24 ore. Oggi non e'
// raggiungibile (`script-src 'self'` impedisce di richiedere script altrove),
// ma e' una regola larga che non serviva a niente: meglio non averla.

// --- Lingua della notifica di push ------------------------------------------
//
// Il corpo della notifica è l'UNICA stringa utente che vive fuori dal documento,
// e ha due vincoli che la rendono diversa da tutte le altre.
//
// 1. Un service worker NON può importare `src/i18n`: tirerebbe dentro React,
//    zustand e `localStorage` — che nei worker non esiste nemmeno. E non c'è
//    nessun DOM da cui leggere la lingua.
// 2. Il push è VUOTO per costruzione (nessun contenuto passa dal gateway), quindi
//    il testo non può arrivare dal server. È una scelta di privacy, non una
//    limitazione da aggirare: il gateway non deve sapere cosa ci scriviamo.
//
// Soluzione: la lingua la manda l'app (`store/localeStore.ts`) con un
// `postMessage`, e qui restano due stringhe in linea. Sono due, e resteranno
// poche: se un giorno diventassero molte, la risposta non è allungare questo
// elenco ma spostare il testo nel main thread, che la traduzione ce l'ha.
//
// PERCHÉ INDEXEDDB E NON UNA VARIABILE. Un push sveglia il service worker dal
// nulla: al primo push dopo ogni sfratto la memoria è vuota, quindi una
// variabile in memoria darebbe la lingua predefinita quasi sempre — cioè
// esattamente nei casi in cui la notifica serve. Serve una memoria che
// sopravviva allo spegnimento, e nei worker l'unica disponibile è IndexedDB.
//
// Un database a parte (`flectos-sw`) e non quello dell'app: il service worker
// non deve conoscere lo schema di Dexie, e non deve poterlo corrompere.
const MESSAGGI_PUSH: Record<string, string> = {
  en: 'New message',
  it: 'Nuovo messaggio',
}
const LINGUA_PREDEFINITA = 'en'
const DB_SW = 'flectos-sw'
const STORE_SW = 'preferenze'
const CHIAVE_LINGUA = 'lingua'

let linguaInMemoria: string | null = null

function apriDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const richiesta = indexedDB.open(DB_SW, 1)
    richiesta.onupgradeneeded = () => {
      if (!richiesta.result.objectStoreNames.contains(STORE_SW)) {
        richiesta.result.createObjectStore(STORE_SW)
      }
    }
    richiesta.onsuccess = () => resolve(richiesta.result)
    richiesta.onerror = () => reject(richiesta.error)
  })
}

/** La lingua salvata, o quella predefinita. Non lancia mai: una notifica in
 *  inglese è meglio di nessuna notifica. */
async function leggiLingua(): Promise<string> {
  if (linguaInMemoria) return linguaInMemoria
  try {
    const db = await apriDb()
    const valore = await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SW, 'readonly').objectStore(STORE_SW).get(CHIAVE_LINGUA)
      tx.onsuccess = () => resolve(tx.result as string | undefined)
      tx.onerror = () => reject(tx.error)
    })
    db.close()
    linguaInMemoria = valore ?? LINGUA_PREDEFINITA
    return linguaInMemoria
  } catch {
    return LINGUA_PREDEFINITA
  }
}

self.addEventListener('message', (event) => {
  const dati = (event as ExtendableMessageEvent).data as
    | { tipo?: string; valore?: unknown }
    | undefined
  if (dati?.tipo !== 'lingua' || typeof dati.valore !== 'string') return
  // FL-27: il comando deve arrivare da una pagina della nostra origine.
  const mittente = (event as ExtendableMessageEvent).source as Client | null
  if (!mittenteDellaStessaOrigine(mittente?.url, self.location.origin)) return
  // FL-65: si salva solo una lingua che ha davvero un testo. Una sconosciuta
  // ripiegherebbe comunque sull'inglese, e non entra nello storage del worker.
  if (!linguaSupportata(dati.valore, MESSAGGI_PUSH)) return
  linguaInMemoria = dati.valore
  void apriDb()
    .then((db) => {
      const tx = db.transaction(STORE_SW, 'readwrite')
      tx.objectStore(STORE_SW).put(dati.valore, CHIAVE_LINGUA)
      tx.oncomplete = () => db.close()
    })
    .catch(() => { /* senza persistenza resta la memoria: la notifica esce comunque */ })
})

// --- Web Push (Fase 3): sveglia l'app quando arriva un gift wrap ---
// Il push è VUOTO per costruzione (nessun contenuto passa dal gateway): mostriamo
// una notifica generica. L'app, aperta dal click, tira i gift wrap dai relay e
// decifra localmente. userVisibleOnly richiede una notifica per ogni push.
self.addEventListener('push', (event: PushEvent) => {
  event.waitUntil(
    leggiLingua().then((lingua) =>
      self.registration.showNotification('Flectos', {
        // FL-65: `MESSAGGI_PUSH[lingua]` da solo poteva leggere il prototipo.
        body: testoNotificaPush(lingua, MESSAGGI_PUSH, LINGUA_PREDEFINITA),
        icon: NOTIFICATION_ICON,
        badge: NOTIFICATION_BADGE,
        tag: 'flectos-push', // raggruppa i wake ravvicinati
      }),
    ),
  )
})

/**
 * Conversazione da aprire, in attesa che una pagina sia pronta a riceverla.
 *
 * Il click su una notifica non ha sempre qualcuno che ascolta: l'app può essere
 * chiusa, o la scheda appena riesumata dopo essere stata scartata. Senza questo,
 * il tocco portava in primo piano l'ultima schermata guardata invece della chat.
 */
let conversazionePendente: string | null = null

self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const data = event.data as { type?: string } | undefined
  if (data?.type !== 'pending-conversation') return
  const richiedente = event.source as Client | null
  // FL-27: si risponde solo a una pagina nostra.
  if (!mittenteDellaStessaOrigine(richiedente?.url, self.location.origin)) return
  if (conversazionePendente && richiedente && 'postMessage' in richiedente) {
    richiedente.postMessage({ type: 'open-conversation', conversationId: conversazionePendente })
    conversazionePendente = null
  }
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  // Le notifiche mostrate DAL service worker non hanno un `onclick` nella
  // pagina: chi le crea ci mette dentro `data.conversationId`, e il ritorno
  // alla chat giusta passa da qui. Senza, il click porterebbe in primo piano
  // l'ultima schermata guardata.
  const dati = event.notification.data as { conversationId?: string } | undefined
  const conversationId = dati?.conversationId
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const existing = all.find((c) => 'focus' in c)
      if (existing) {
        await existing.focus()
        if (conversationId) {
          // Si manda E si tiene da parte: se la scheda era congelata potrebbe
          // non avere ancora un ascoltatore, e la richiederà appena sveglia.
          conversazionePendente = conversationId
          existing.postMessage({ type: 'open-conversation', conversationId })
        }
        return
      }
      // App chiusa, oppure una scheda che non ha ancora un ascoltatore (appena
      // riesumata, o in fase di avvio): il postMessage andrebbe nel vuoto. Si
      // tiene da parte la conversazione e la pagina viene a chiederla quando è
      // pronta, vedi il messaggio 'pending-conversation'.
      conversazionePendente = conversationId ?? null
      await self.clients.openWindow('/')
    })()
  )
})
