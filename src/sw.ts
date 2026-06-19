/// <reference lib="webworker" />

import { PrecacheController } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkOnly, NetworkFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

// Use our own PrecacheController instance (not the workbox default singleton)
// so we can register install but NOT activate — workbox's activate deletes old
// cache entries, which is the root cause of "HTML served as JS → SyntaxError"
// on iOS 18.7 PWA when new SW claims old pages still referencing old-hash URLs.
const controller = new PrecacheController()
controller.addToCacheList(self.__WB_MANIFEST)

self.addEventListener('install', event => {
  // Cache all assets from the new manifest, then skip waiting immediately.
  event.waitUntil(
    controller.install(event).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  // Claim clients so controllerchange fires on old pages, triggering
  // workbox-window's auto-reload (window.location.reload()).
  // We intentionally skip controller.activate() so old cache entries are
  // NOT deleted: when old pages (now claimed) fetch old-hash chunks before
  // the reload completes, caches.match() finds them and returns valid JS
  // instead of letting the request fall through to the server (which would
  // return index.html → SyntaxError: Unexpected EOF on iOS PWA).
  event.waitUntil(self.clients.claim())
})

// /assets/**: search ALL caches first (new precache + surviving old precache),
// then network. Registered before the precache route so it runs first and
// can serve old-hash chunks that are no longer in the new manifest but are
// still present in the old precache cache storage (because we skip activate).
registerRoute(
  ({ url }: { url: URL }) => url.pathname.startsWith('/assets/'),
  async ({ request }: { request: Request }) => {
    const cached = await caches.match(request)
    if (cached) return cached
    return fetch(request)
  }
)

// Navigation fallback: serve /index.html for all SPA navigations.
// createHandlerBoundToURL uses our controller (not the default singleton).
const indexHandler = controller.createHandlerBoundToURL('/index.html')
registerRoute(
  new NavigationRoute(indexHandler, {
    denylist: [/^\/__.*$/, /\/api\//, /\.\w{2,6}$/],
  })
)

// Same-origin non-asset requests (icons, favicon, manifest.json, etc.):
// serve from current precache with network fallback.
registerRoute(
  ({ sameOrigin, request }: { sameOrigin: boolean; request: Request }) =>
    sameOrigin && request.mode !== 'navigate',
  controller.strategy
)

// Nostr relay WebSockets — never cache
registerRoute(/^wss?:\/\/.*/i, new NetworkOnly(), 'GET')

// Nostr profile cache — network-first, 24h TTL, max 200 entries
registerRoute(
  /^https:\/\/.*\/profile/,
  new NetworkFirst({
    cacheName: 'nostr-profiles',
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 86400 })],
  }),
  'GET'
)
