// Riscrittura della `<head>` per le pagine pubbliche con prefisso di lingua.
//
// Cosa fa: quando arriva una richiesta per `/en/` o `/it/`, serve l'HTML della
// SPA con `lang`, titolo, descrizione, Open Graph, JSON-LD, canonical e `og:url`
// della lingua richiesta. Per ogni altro percorso non fa niente e passa la
// richiesta avanti (`context.next()`).
//
// Perché è una Function e non due `index.html`. Pages serve un file statico per
// `/`; per `/it/` servirebbe un secondo documento intero, che dal primo giorno
// divergerebbe (una riga di copy cambiata solo in uno dei due). Qui l'HTML è uno
// e cambiano i pochi valori che dipendono dalla lingua.
//
// Perché NON è un redirect. Un redirect da `/it/` a `/` direbbe a Google che la
// pagina italiana non esiste, e l'hreflang dichiarato in `sitemap.xml`
// punterebbe a un URL che rimanda altrove: le due versioni linguistiche
// smetterebbero di essere varianti della stessa pagina. Serve un 200.
//
// Cosa NON fa, di proposito: non decide la lingua dell'APP. Quella resta la
// preferenza salvata sul dispositivo, e il percorso non la tocca. Vedi il
// commento in `src/i18n/publicPath.ts`.
//
// Nota sul perimetro: il middleware gira su OGNI richiesta, compresi asset e
// API. Il primo controllo è un `exec` su un percorso breve, e tutto ciò che non
// è `/en/` o `/it/` esce subito. Aggiungere lavoro prima di quel controllo
// rallenterebbe ogni asset del sito.
import { htmlLocalizzato } from './lib/seo'
import { linguaDaPercorso } from './lib/lingua'
import { combacia } from '../src/lib/routing/percorsiHash'
import { conHeaderSicurezza } from './lib/sicurezza'

// Il tipo del contesto si deriva dalla dichiarazione vera (`PagesFunction` senza
// generico, com'era prima): questo middleware tocca solo `request` e `env.ASSETS`.
type Contesto = Parameters<PagesFunction>[0]

/**
 * Unica uscita del middleware (FL-28).
 *
 * `_headers` NON si applica alle risposte delle Pages Functions: la
 * documentazione Cloudflare lo dice esplicitamente, e la conseguenza era che
 * `/api/*` e `/blossom/*` uscivano senza `nosniff` — cioè il percorso che serve
 * CONTENUTO di terzi dallo stesso origin dell'app era l'unico senza la difesa
 * contro lo sniffing del tipo. Le intestazioni si applicano qui, in un punto
 * solo, invece che in ognuno dei ritorni: un `return` aggiunto domani non può
 * dimenticarsele.
 */
export const onRequest: PagesFunction = async (context) =>
  conHeaderSicurezza(await rispondi(context), context.request)

/** Il corpo del middleware: riscrittura della `<head>` per `/en/` e `/it/`. */
async function rispondi(context: Contesto): Promise<Response> {
  const url = new URL(context.request.url)

  // --- Deep link in forma di PATH -------------------------------------------
  //
  // `flectos.com/privacy` deve aprire l'informativa. Non lo faceva, e il modo in
  // cui falliva merita di essere scritto perché è controintuitivo.
  //
  // `public/_redirects` riscrive `/privacy` su `/index.html` con 200. Ma Pages
  // NORMALIZZA `/index.html` in `/`, con un 308 — lo si vede chiedendo
  // direttamente `/index.html`, che risponde 308 verso `/`. Quindi la
  // riscrittura finiva su un percorso che a sua volta redirige, e il percorso
  // originale spariva PRIMA che il JavaScript partisse: la riscrittura in
  // `main.tsx` non vedeva mai `/privacy`, perché a quel punto l'URL era `/`.
  //
  // Risultato: ogni URL in forma di path — `/privacy`, `/terms`, `/security`,
  // `/login` — portava alla home. Compreso il campo `Policy` di
  // `.well-known/security.txt`, cioè l'indirizzo che si pubblica a chi cerca
  // come segnalare una vulnerabilità.
  //
  // Qui il redirect lo facciamo NOI, verso la forma con frammento, che è quella
  // che l'app instrada davvero. Il middleware gira prima di `_redirects`, quindi
  // la normalizzazione di Pages non entra mai in gioco.
  //
  // 302 e non 308, ed è una scelta: un permanente resta nella cache del browser
  // finché non si svuota, e le pagine legali hanno un futuro dichiarato in
  // percorsi VERI (vedi la nota in `public/sitemap.xml`). Il giorno in cui
  // `/privacy` sarà una rotta sua, un 308 cablato nei browser la combatterebbe.
  if (
    (context.request.method === 'GET' || context.request.method === 'HEAD') &&
    (url.pathname === '/repo' || url.pathname === '/repo/')
  ) {
    const res = Response.redirect(`${url.origin}/#/beta${url.search}`, 302)
    const headers = new Headers(res.headers)
    headers.set('X-Robots-Tag', 'noindex, nofollow')
    return new Response(null, { status: 302, headers })
  }

  if (
    (context.request.method === 'GET' || context.request.method === 'HEAD') &&
    combacia(url.pathname)
  ) {
    const res = Response.redirect(`${url.origin}/#${url.pathname}${url.search}`, 302)
    if (url.pathname === '/beta' || url.pathname.startsWith('/beta/')) {
      const headers = new Headers(res.headers)
      headers.set('X-Robots-Tag', 'noindex, nofollow')
      return new Response(null, { status: 302, headers })
    }
    return res
  }

  const lingua = linguaDaPercorso(url.pathname)
  if (!lingua) return context.next()

  // Solo GET/HEAD: su un altro metodo non c'è un documento da riscrivere, e
  // servirne uno al posto della risposta vera sarebbe peggio di un 404.
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return context.next()
  }

  // Un URL solo per pagina: `/it` va a `/it/`.
  //
  // Entrambi servirebbero lo stesso documento, e due URL con lo stesso
  // contenuto sono due pagine che competono fra loro. Il canonical lo direbbe
  // comunque, ma dirlo DOPO aver servito la pagina è un rimedio; un 308 lo
  // dice prima e non lascia nascere la copia.
  //
  // 308 e non 301: conserva metodo e corpo per definizione, quindi non può
  // trasformare in GET una richiesta che GET non era. Qui arrivano solo GET e
  // HEAD, ma la scelta non dipende da un controllo fatto tre righe sopra.
  if (!url.pathname.endsWith('/')) {
    return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 308)
  }

  // L'HTML della SPA si prende dal file statico, così la riscrittura non duplica
  // il documento né la logica che lo genera.
  const risposta = await context.env.ASSETS.fetch(
    new Request(new URL('/index.html', url.origin).toString(), { method: 'GET' }),
  )
  if (!risposta.ok) return context.next()

  const headers = new Headers(risposta.headers)
  // Le intestazioni di sicurezza e di cache arrivano da `public/_headers`, che
  // Pages applica alla risposta di `/index.html`. Si ereditano invece di
  // riscriverle qui: una seconda copia della CSP sarebbe una seconda cosa da
  // tenere aggiornata, e la prima che si dimentica apre un buco.
  headers.set('Content-Type', 'text/html; charset=utf-8')
  // Il corpo è cambiato rispetto all'asset: una `Content-Length` ereditata
  // troncherebbe la risposta.
  headers.delete('Content-Length')

  const html = await risposta.text()
  const corpo = context.request.method === 'HEAD' ? null : htmlLocalizzato(html, lingua)
  return new Response(corpo, { status: 200, headers })
}
