// Regole di routing del service worker, isolate dal worker (che ha effetti
// collaterali su `self`) così da poterle testare senza avviare un browser.
//
// PERIMETRO INFRASTRUTTURALE. `/cdn-cgi/` è di Cloudflare: login e callback di
// Access vivono lì. Se il fallback SPA o la cache applicativa li intercettano,
// il browser riceve la homepage al posto della risposta di autenticazione e il
// login non può completarsi.

import { isShareTargetPath } from '../share/shareTargetPolicy'

/** Percorsi che non devono MAI essere serviti dalla SPA o dalla cache app. */
export const NAVIGATION_DENYLIST: RegExp[] = [
  /^\/__.*$/, // endpoint interni/preview
  /\/api\//, // Functions
  /\.\w{2,6}$/, // file con estensione (asset, manifest, icone…)
  /^\/cdn-cgi\//, // infrastruttura Cloudflare (Access login/callback)
]

/** Vero per i percorsi riservati all'infrastruttura Cloudflare. */
export function isInfrastructurePath(pathname: string): boolean {
  return pathname.startsWith('/cdn-cgi/')
}

/**
 * La regola generica "same-origin non-navigate" (precache + rete) non deve
 * coprire `/cdn-cgi/`: quelle richieste devono raggiungere Cloudflare.
 */
export function shouldHandleStatic(input: {
  sameOrigin: boolean
  mode: string
  pathname: string
}): boolean {
  return (
    input.sameOrigin &&
    input.mode !== 'navigate' &&
    !isInfrastructurePath(input.pathname) &&
    !isShareTargetPath(input.pathname)
  )
}
